// A clone's terminal on the dashboard (GET /api/instances/<id>/terminal): the owner's, read only, a live local clone's only.
// Fake tmux, temp home; no real model. The fake records every call so "never writes to the pane" is checked, not assumed.

import type { InstanceService, InstanceTmux } from '../src/instances/instance-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { instanceRoutes } from '../src/instances/instance-routes.ts'
import { createInstanceService } from '../src/instances/instances.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'clone-term-'))
  dirs.push(home)
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  const sessions = new Set<string>()
  const calls: string[] = []
  const tmux: InstanceTmux = {
    has: async s => sessions.has(s),
    start: async s => { sessions.add(s); return true },
    kill: async s => { calls.push(`kill ${s}`); return sessions.delete(s) },
    type: async (s, t) => { calls.push(`type ${s} ${t}`); return true },
    pane: async s => (sessions.has(s) ? '● Reading the tomato notes\n● Writing the plan\n' : null),
  }
  let n = 0
  const svc = createInstanceService({
    home, tmux, mail: { send: async () => {}, replies: async () => [] }, now: () => Date.parse('2026-12-11T12:00:00Z'), claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {},
    newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    botInfo: async a => (a === 'helperbot' ? { dir: agentDir, botCmd: 'claude --model opus' } : null),
    brainHead: async () => 'abc1234',
  })
  return { svc, sessions, calls }
}

const owner = { access: 'full' as const, via: 'session' as const, signIn: true }
const get = (svc: InstanceService, id: string, ctx: object = owner, method = 'GET') =>
  instanceRoutes(new Request(`http://x/api/instances/${id}/terminal`, { method }), new URL(`http://x/api/instances/${id}/terminal`), ctx as never, { instances: svc, log: () => {} })

describe('a clone\'s terminal', () => {
  test('the owner reads the pane as text, and nothing is sent to it', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    const before = f.calls.length
    const res = await get(f.svc, r.instance.id)
    expect(res?.status).toBe(200)
    expect(await res!.json()).toEqual({ id: r.instance.id, text: '● Reading the tomato notes\n● Writing the plan\n' })
    expect(f.calls.length).toBe(before)
  })

  test('anyone but the signed-in owner is refused, and the pane is not read', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    for (const ctx of [{ access: 'full', via: 'loopback', signIn: true }, { access: 'full', via: 'session', signIn: true, scope: 'full' }, { access: 'full', via: 'perimeter' }]) {
      const res = await get(f.svc, r.instance.id, ctx)
      expect(res?.status).toBe(403)
      expect(JSON.stringify(await res!.json())).not.toContain('tomato')
    }
  })

  test('an unknown, malformed or ended clone is refused', async () => {
    const f = await fixture()
    expect((await get(f.svc, 'i-deadbeef'))?.status).toBe(404)
    expect((await get(f.svc, 'nope'))?.status).toBe(404)
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    await f.svc.end(r.instance.id, { by: 'the owner' })
    expect((await get(f.svc, r.instance.id))?.status).toBe(409)
  })

  test('a clone whose session is gone is refused', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    f.sessions.clear()
    expect((await get(f.svc, r.instance.id))?.status).toBe(409)
  })

  test('a remote clone says which computer, and no view is made', async () => {
    const remote = { id: 'i-00000009', agent: 'helperbot', remote: { worker: 'demo-linux', job: 'j-1', after: 0 } }
    const svc = {
      get: async () => remote,
      pane: async () => ({ ok: false as const, status: 409, error: "This clone runs on demo-linux; its terminal isn't viewable from here yet." }),
    } as unknown as InstanceService
    const res = await get(svc, 'i-00000009')
    expect(res?.status).toBe(409)
    expect(await res!.json()).toMatchObject({ error: expect.stringContaining('demo-linux'), reason: 'remote', computer: 'demo-linux' })
  })

  test('only GET: a POST (keys) is refused', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    expect((await get(f.svc, r.instance.id, owner, 'POST'))?.status).toBe(405)
    expect(f.calls.filter(c => c.startsWith('type'))).toEqual([])
  })
})
