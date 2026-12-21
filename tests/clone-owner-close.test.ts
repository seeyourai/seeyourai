// The owner closing a clone, and a clone's notes (instances/instances.ts end, the note tool, pullEvents).
import type { InstanceJobs, InstanceTmux } from '../src/instances/instance-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInstanceService } from '../src/instances/instances.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import { readThread } from '../src/chat/store.ts'
import { callBridge } from '../src/workers/tool-bridge.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

const fakeTmux = (): InstanceTmux => {
  const s = new Set<string>()
  return { has: async x => s.has(x), start: async x => { s.add(x); return true }, kill: async x => s.delete(x), type: async () => true }
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'owner-close-'))
  dirs.push(home)
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  let n = 0
  const sent: { subject: string; body: string }[] = []
  const job: { value: Record<string, unknown> | null; events: Record<string, unknown>[] } = { value: { id: 'j-remote1', status: 'running' }, events: [] }
  const jobs = {
    create: async () => ({ ok: true as const, job: { id: 'j-remote1' } }),
    cancel: async () => ({ ok: true }), get: async () => job.value, events: async () => ({ events: job.events.splice(0), next: 1 }), message: async () => ({ ok: true }), list: async () => [], pruneEvents: async () => {},
  } as unknown as InstanceJobs
  const svc = createInstanceService({
    home, tmux: fakeTmux(), jobs, now: () => Date.parse('2026-12-14T12:00:00Z'), claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {}, version: () => '2026.12.14',
    newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    botInfo: async a => (a === 'helperbot' ? { dir: agentDir } : null),
    brainHead: async () => '3b18e42c0ffee',
    mail: { send: async m => { sent.push(m) }, replies: async () => [] },
  })
  return { home, svc, sent, job }
}
const via = async (f: Awaited<ReturnType<typeof fixture>>, id: string, call: unknown) => {
  const bridge = join(f.home, 'instances', `${id}.bridge`)
  const p = callBridge(bridge, call, { timeoutMs: 5000, pollMs: 10 })
  for (let k = 0; k < 200; k++) { await f.svc.tick(); await new Promise(r => setTimeout(r, 10)); if ((await readdir(bridge)).some(n => n.startsWith('res-'))) break }
  return p
}

describe('owner close mail', () => {
  test('a remote clone whose job already called done sends its done report, not the closed-by-owner mail', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', on: 'demo-host', repo: 'https://example.com/demo/repo.git', ref: 'main' } as never)
    if (!r.ok) throw new Error(r.error)
    f.job.value = { id: 'j-remote1', status: 'done', result: 'All finished' }
    await f.svc.end(r.instance.id, { by: 'the owner', owner: true, reason: 'ended from the dashboard' })
    expect(f.sent.map(m => m.subject)).toEqual([`Instance ${r.instance.id} is done`])
    expect(f.sent[0]!.body).toContain('All finished')
  })

  test('the CLI ending a local clone that has not called done mails the agent; a restart or the agent itself does not', async () => {
    const f = await fixture()
    const a = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!a.ok) throw new Error(a.error)
    const out: string[] = []
    const code = await runInstanceCli(['end', a.instance.id], { home: f.home, service: f.svc, env: {}, cwd: f.home, write: (s: string) => { out.push(s) } })
    expect(code).toBe(0)
    expect(f.sent.map(m => m.subject)).toEqual([`Instance ${a.instance.id} was closed by the owner`])
    const b = await f.svc.start({ agent: 'helperbot', task: 'y' })
    if (!b.ok) throw new Error(b.error)
    await f.svc.end(b.instance.id, { reason: 'restarted' })
    const c = await f.svc.start({ agent: 'helperbot', task: 'z' })
    if (!c.ok) throw new Error(c.error)
    await f.svc.end(c.instance.id, { by: 'helperbot', reason: 'ended by its agent' })
    expect(f.sent.length).toBe(1)
  })
})

describe('note with files and choices', () => {
  test('posts the files, then the decision card', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    const file = join(f.home, 'agents', 'helperbot', 'pic.txt')
    await writeFile(file, 'hello')
    const res = await via(f, r.instance.id, { tool: 'note', text: 'Here it is. Archive this clone?', files: [file], choices: ['Archive it', 'Not yet'] })
    expect(res.ok).toBe(true)
    const t = await readThread(f.home, 'helperbot', r.instance.id)
    expect(t.some(m => !m.decision && m.text.includes('Here it is'))).toBe(true)
    expect((t.find(m => m.decision)?.decision as { choices: string[] } | undefined)?.choices).toEqual(['Archive it', 'Not yet'])
  })
})

describe('a worker clone note with choices', () => {
  test('shows as a decision card in the owner thread', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x', on: 'demo-host', repo: 'https://example.com/demo/repo.git', ref: 'main' } as never)
    if (!r.ok) throw new Error(r.error)
    f.job.events.push({ type: 'note', text: "That's done. Archive this clone?", choices: ['Archive it', 'Not yet'] })
    await f.svc.tick()
    const card = (await readThread(f.home, 'helperbot', r.instance.id)).find(m => m.decision)
    expect((card?.decision as { choices: string[] } | undefined)?.choices).toEqual(['Archive it', 'Not yet'])
  })
})
