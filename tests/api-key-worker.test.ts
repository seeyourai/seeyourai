// An API key of the owner's, end to end: the real daemon with its real routes, a worker in a process of its own that joined it, and a
// stand-in for Anthropic's API on this computer. What it rules out: a key that stays in a file, a record, an event or a log of either
// computer after the job, also when the worker is killed; that a command of the job can see it in its environment; and an error of the
// API taken for the wrong thing. Invented names and keys; nothing leaves this computer.

import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authSetPassword } from '../src/access/auth-cli.ts'
import { authDir, createSession, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import type { TailnetNode } from '../src/access/host-credential.ts'
import type { ApiKeysAnswer } from '../src/api-keys/view.ts'
import { type DaemonOpts, startDaemon } from '../src/commands/daemon.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { joinPrimary } from '../src/workers/worker-join.ts'
import { ensureWorkerCert } from '../src/workers/worker-trust.ts'

const W = 'demo-worker'
const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] })
const WORKER = node({ nodeId: 'nw', name: W, hostname: W, ips: ['100.64.0.2'] })
const net = (self: TailnetNode, peer: TailnetNode) => ({ whois: async (ip: string) => [self, peer].find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self, peers: [peer] }) })
const voice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService
const secret = (n: number) => `sk-ant-fake-example-key-${String(n).padStart(4, '0')}`

const cleanups: (() => unknown)[] = []
afterAll(async () => { for (const c of cleanups.reverse()) await Promise.resolve(c()).catch(() => {}) })

async function pair() {
  const root = await mkdtemp(join(tmpdir(), 'syai-key-e2e-'))
  const at = Object.fromEntries(['primary', 'worker', 'scratch', 'reports', 'tmp'].map(d => [d, join(root, d)])) as Record<'primary' | 'worker' | 'scratch' | 'reports' | 'tmp', string>
  for (const d of Object.values(at)) await mkdir(d)
  await mkdir(join(at.primary, 'bots'))

  // The API: what it says to each key.
  const says: Record<string, object> = {}
  const asked: { key: string | null; workspace: string | null; body: string }[] = []
  const api = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    const key = req.headers.get('x-api-key')
    asked.push({ key, workspace: req.headers.get('anthropic-workspace-id'), body: await req.text() })
    return Response.json(says[key ?? ''] ?? {})
  } })
  cleanups.push(() => api.stop(true))

  await authSetPassword('correct horse battery', { seeyouraiHome: at.primary })
  const auth = authDir(at.primary)
  await saveAuth(auth, { ...(await loadAuth(auth)), enforce: true })
  const cookie = await createSession(auth, 'password', { now: Date.now(), ttlMs: 3600_000, meta: { method: 'password', scope: 'owner' } as never })
  const logs: string[] = []
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
  cleanups.push(() => err.mockRestore())
  const daemonNet = net(PRIMARY, { ...WORKER, ips: ['127.0.0.1'] }), workerNet = net(WORKER, { ...PRIMARY, ips: ['127.0.0.1'] })
  const s = await startDaemon({
    port: 0, hostname: '127.0.0.1', botsDir: join(at.primary, 'bots'), seeyouraiHome: at.primary, hasSession: async () => false, version: 'test', log: (l: string) => { logs.push(l) },
    tlsAutoRenew: false, voice, appApiPort: null, ownerName: null, remotePeers: async () => [], deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    tailnet: daemonNet, jobs: createJobService({ home: at.primary, authDirPath: auth, botDir: async () => null, log: l => { logs.push(l) } }), jobSweepMs: 3_600_000, workerPort: 0, localRunner: false, boardWatch: false,
  } as DaemonOpts)
  cleanups.push(() => s.stop())

  const url = `http://127.0.0.1:${s.port}`
  const call = async (path: string, body?: object) => {
    const r = await fetch(url + path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { cookie: `sya_session=${cookie}`, origin: url, 'content-type': 'application/json' } })
    const text = await r.text()
    if (!r.ok) throw new Error(`${path}: ${r.status} ${text}`)
    return { text, body: JSON.parse(text) as Record<string, any> }
  }
  const out: string[] = []
  await runWorkerCli(['invite', W, '--address', '127.0.0.1'], { port: s.port, workerPort: s.workerPort, terminal: { isTTY: true, ask: async () => 'correct horse battery' }, home: at.primary, tailnet: daemonNet, ownerCheck: async () => null, write: x => { out.push(x) } })
  const link = /\n {4}(seeyourai:\/\/join\?\S+)\n/.exec(out.join(''))?.[1]
  if (!link) throw new Error(`invite: ${out.join('')}`)
  // As in fixtures/key-worker.ts: the certificate itself is another test's.
  const { cert } = await ensureWorkerCert(auth)
  const joined = await joinPrimary(link, { home: at.worker, tailnet: workerNet, probe: async () => ({ cert }), fetch: ((u: string, init: RequestInit) => fetch(u, { ...init, tls: { rejectUnauthorized: false } } as RequestInit)) as never })
  if (!joined.ok) throw new Error(`join: ${joined.error}`)

  /** The worker's own process, and all it printed. */
  const said: string[] = []
  const start = () => {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures/key-worker.ts'), JSON.stringify({ home: at.worker, scratch: at.scratch, tmp: at.tmp, api: `http://127.0.0.1:${api.port}`, reports: at.reports, primary: { ...PRIMARY, ips: ['127.0.0.1'] }, self: WORKER })],
      { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH, HOME: at.scratch, TMPDIR: at.tmp, ...(process.env.SEEYOURAI_TEST_SANDBOX ? { SEEYOURAI_TEST_SANDBOX: process.env.SEEYOURAI_TEST_SANDBOX } : {}) } })
    for (const o of [p.stdout, p.stderr]) void (async () => { for await (const c of o) said.push(new TextDecoder().decode(c)) })()
    cleanups.push(() => p.kill(9))
    return p
  }
  const until = async (what: string, ok: () => Promise<boolean> | boolean, ms = 12_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(40)) if (await ok()) return
    throw new Error(`waited for: ${what}\n${said.join('').slice(-3000)}\n${logs.slice(-20).join('\n')}`)
  }
  const keys = async () => (await call('/api/api-keys')).body as unknown as ApiKeysAnswer
  const addKey = async (n: number, o: object = {}) => { await call('/api/api-keys', { do: 'add', name: `key ${n}`, key: secret(n), amountUsd: 100, computers: [W], ...o }) }
  const run = async () => (await call('/api/jobs', { prompt: 'Fix the login page', on: W, model: 'claude-example-1' })).body.job.id as string
  const job = async (id: string) => (await call(`/api/jobs/${id}`)).body.job as Record<string, any>
  const over = async (id: string) => { await until(`${id} to end`, async () => /done|failed/.test((await job(id)).status)); return job(id) }
  /** Every file on either computer with that text, by its path; the owner's own list is the one place it may be. */
  const filesWith = async (text: string) => {
    const found: string[] = []
    for (const e of await readdir(root, { recursive: true, withFileTypes: true })) {
      const f = join(e.parentPath, e.name)
      if (e.isFile() && !f.endsWith(join('primary', 'job-credentials', 'api-keys.json')) && await readFile(f).then(b => b.includes(text), () => false)) found.push(f.slice(root.length + 1))
    }
    return found
  }
  const events = async (id: string) => (await call(`/api/jobs/${id}/events?after=0`).catch(() => call(`/api/jobs/${id}`))).text
  return { at, says, asked, logs, said, start, until, keys, addKey, call, run, job, over, filesWith, events }
}

const { describe: listening } = needs('listen')
listening('a key goes to a worker with its job, and is gone with it', () => {
  let r: Awaited<ReturnType<typeof pair>>
  let worker: ReturnType<typeof r.start>
  beforeAll(async () => {
    r = await pair()
    worker = r.start()
    await r.until('the worker to say what it has', async () => JSON.stringify((await r.call('/api/workers')).body).includes('claude-code'))
  }, 60_000)

  test('it pays for the job, over the real link; afterwards it is nowhere but in the owner’s list', async () => {
    await r.addKey(1, { workspaceId: 'wrkspc_example1' })
    const id = await r.run()
    const j = await r.over(id)
    expect(j).toMatchObject({ status: 'done', runner: 'agent-sdk', billing: 'api-key', costUsd: 0.5, apiKey: { name: 'key 1' } })
    expect(r.asked).toEqual([{ key: secret(1), workspace: 'wrkspc_example1', body: JSON.stringify({ model: 'claude-example-1' }) }])
    expect((await r.keys()).keys[0]).toMatchObject({ usedUsd: 0.5, running: 0 })
    // The model said it twice: in its words and in its result.
    expect(j.result).not.toContain('sk-ant')
    expect(await readFile(join(r.at.reports, 'job-sees.txt'), 'utf8')).toContain('Fix the login page')
    await r.until('the worker to clean up', async () => r.said.join('').includes(`state ${id} cleaned`))
    expect(await r.filesWith(secret(1))).toEqual([])
    expect(await r.events(id)).not.toContain(secret(1))
    expect([...r.logs, ...r.said].join('\n')).not.toContain(secret(1))
  }, 40_000)

  test('whatever the API says no with, the job does not fail: it waits for the account, on no key; no credit and a wrong key are out, a busy moment lets the key rest, and three other errors in a row take it out', async () => {
    const now = async () => (await r.keys()).keys.map(k => k.refused ?? (k.restsUntil ? 'rests' : 'good'))
    const { job } = r
    /** A run on key `n` that ends so: the job is not over, and waits for the Claude account (which is out here) alone. */
    const no = async (n: number, kind: string, message = `The API said ${kind}.`) => {
      r.says[secret(n)] = { error: { kind, message } }
      const before = r.asked.length
      const id = await r.run()
      await r.until(`${id} to be back from the key`, async () => r.asked.length > before && (await job(id)).status === 'queued')
      expect([kind, r.asked[before]!.key]).toEqual([kind, secret(n)])
      const j = await job(id)
      expect([kind, j.apiKey, j.interrupted.limit.key !== 'cap', j.waitsFor]).toEqual([kind, undefined, true, expect.stringContaining('no API key may pay for this job')])
      await r.call(`/api/jobs/${id}/cancel`, {})
    }
    await no(1, 'billing_error', 'Your credit balance is too low to access the Anthropic API.')
    await r.addKey(2)
    expect(await now()).toEqual(['credit', 'good'])
    const good = async () => { for (const k of (await r.keys()).keys) if (k.name === 'key 2') await r.call('/api/api-keys', { do: 'good', id: k.id }) }
    for (const kind of ['rate_limit', 'overloaded', 'server_error']) {
      await no(2, kind)
      expect([kind, await now()]).toEqual([kind, ['credit', 'rests']])
      await good()
    }
    for (const kind of ['account_on_hold', 'something_new']) { await no(2, kind); expect([kind, await now()]).toEqual([kind, ['credit', 'good']]) }
    await no(2, 'invalid_request', 'prompt is too long: 210000 tokens > 200000 maximum')
    expect(await now()).toEqual(['credit', 'good'])
    await no(2, 'model_not_found')
    expect(await now()).toEqual(['credit', 'failing'])
    await r.addKey(3)
    await no(3, 'authentication_failed', 'invalid x-api-key')
    expect(await now()).toEqual(['credit', 'failing', 'wrong'])
    delete r.says[secret(3)]
    for (const k of (await r.keys()).keys) if (k.name === 'key 3') await r.call('/api/api-keys', { do: 'good', id: k.id })
    expect(await r.over(await r.run())).toMatchObject({ status: 'done', apiKey: { name: 'key 3' } })
    for (const n of [1, 2, 3]) expect(await r.filesWith(secret(n))).toEqual([])
    expect([...r.logs, ...r.said].join('\n')).not.toContain('sk-ant')
  }, 90_000)

  test('the worker is killed in the middle: started again, the key is gone from it, and all it had set aside counts', async () => {
    r.says[secret(3)] = { hang: true }
    const before = r.asked.length
    const id = await r.run()
    await r.until('the job to ask the API', () => r.asked.length > before)
    // It is in a private file of that worker while the job runs, and nowhere else.
    expect(await r.filesWith(secret(3))).toEqual([join('worker', 'worker', 'run', `${id}.key`)])
    worker.kill(9)
    await worker.exited
    delete r.says[secret(3)]
    worker = r.start()
    await r.until('the new worker to clear up', async () => !(await r.filesWith(secret(3))).length)
    expect((await r.keys()).keys[2]).toMatchObject({ running: 1, runningUsd: 5 })
  }, 60_000)

  test('a key that is not for this worker never leaves the main computer', async () => {
    const before = r.asked.length
    for (const k of (await r.keys()).keys) await r.call('/api/api-keys', { do: 'remove', id: k.id })
    await r.addKey(4, { computers: ['this-computer'] })
    const j = await r.over(await r.run())
    expect(j).not.toHaveProperty('apiKey')
    expect(r.asked.length).toBe(before)
    expect(await r.filesWith(secret(4))).toEqual([])
  }, 40_000)
})
