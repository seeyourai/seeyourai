// `job run --allow-host` for a host that is not on the owner's list: the CLI must say so, loudly, and exit non-zero.
// Real route handler, fake home, invented names.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
import { saveAllowedHosts } from '../src/lib/jobs/allow-hosts.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-allowhostcli-'))
  temps.push(home)
  const aDir = authDir(home)
  const inv = await createInvite(aDir, 'demo-linux', Date.now())
  if (!inv.ok) throw new Error(inv.error)
  const en = await consumeInvite(aDir, inv.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!en.ok) throw new Error(en.error)
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  const agent = { access: 'full', via: 'loopback' } as const
  const fetch = async (url: string, init?: RequestInit) => {
    const req = new Request(url, init)
    return (await jobRoutes(req, new URL(req.url), agent, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false }))!
  }
  const out: string[] = []
  const deps = { home, port: 1, env: { BOT_NAME: 'helperbot' } as Record<string, string>, cwd: '/', write: (s: string) => { out.push(s) }, owner: async () => 'ours' as const, fetch }
  return { out, deps }
}

describe('job run --allow-host off the owner\'s list', () => {
  test('an agent is told plainly, exits non-zero, and no job is made', async () => {
    const t = await setup()
    const code = await runJobCli(['run', '--on', 'demo-linux', '--allow-host', 'github.com', '--detach', 'x'], t.deps)
    const text = t.out.join('')
    expect(code).not.toBe(0)
    expect(text).toContain('github.com')
    expect(text).toContain('allowed hosts list')
    expect(text).toContain('/api/jobs/allowed-hosts')
    expect(text).toContain('No job was started')
    t.out.length = 0
    const list = await runJobCli(['list'], t.deps)
    expect(list).toBe(0)
    expect(t.out.join('')).not.toContain('j-')
  })

  test('a job on this computer with no terminal: the refusal and the allowed-hosts reason, never silence', async () => {
    const t = await setup()
    const code = await runJobCli(['run', '--on', 'local', '--allow-host', 'github.com', '--detach', 'x'], {
      ...t.deps,
      createAsOwner: async () => ({ ok: false, error: 'Only you can start a job on this computer, and it needs you at a terminal.' }),
    })
    const text = t.out.join('')
    expect(code).not.toBe(0)
    expect(text).toContain('seeyourai: Only you can start a job')
    expect(text).toContain('allowed hosts list')
  })

  test('errors go to stderr when the command gives one', async () => {
    const t = await setup()
    const err: string[] = []
    const code = await runJobCli(['run', '--on', 'demo-linux', '--allow-host', 'github.com', 'x'], { ...t.deps, writeErr: s => { err.push(s) } })
    expect(code).not.toBe(0)
    expect(err.join('')).toContain('github.com')
    expect(t.out.join('')).toBe('')
  })

  test('a person at the terminal (no agent) signs in as the owner for it', async () => {
    const t = await setup()
    const calls: { path: string; body: object }[] = []
    const code = await runJobCli(['run', '--on', 'demo-linux', '--allow-host', 'github.com', '--detach', 'x'], {
      ...t.deps, env: {},
      asOwnerCall: async (_w, path, body) => { calls.push({ path, body }); return { ok: true, body: { job: { id: 'j-abcdef9', worker: 'demo-linux', status: 'queued' } } } },
    })
    expect(code).toBe(0)
    expect(calls[0]?.path).toBe('/api/jobs')
    expect(t.out.join('')).toContain('j-abcdef9')
  })

  test('a listed host needs nobody', async () => {
    const t = await setup()
    await saveAllowedHosts(t.deps.home, ['github.com'])
    const code = await runJobCli(['run', '--on', 'demo-linux', '--allow-host', 'github.com', '--detach', 'x'], t.deps)
    expect(code).toBe(0)
  })
})
