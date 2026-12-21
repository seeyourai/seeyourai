// Worker self-check: a release proves a real job works on the worker's own machine before it claims any.
// An injected runner and clock; no real Claude Code, Tailscale, daemon or home.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { alertSelfCheckOnce, clearSelfCheck, ensureSelfCheck, expectedSelfCheckHash, explainReason, readSelfCheck, selfCheckWords, type SelfCheckRun } from '../src/workers/worker-self-check.ts'
import { parseWorkerInfo, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { WorkerPausedError, isWorkerPaused, setWorkerPaused } from '../src/workers/worker-kit.ts'
import { authorizeWorkerCommand } from '../src/workers/worker-manage.ts'
import { loadPrimary, primaryPath } from '../src/workers/worker-primary.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'

const temps: string[] = []
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'syai-selfcheck-')); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const nonceOf = (prompt: string): string => /printf %s (\S+)/.exec(prompt)![1]!
/** A runner whose sandbox really ran the command: it answers with the right hash of the nonce in the prompt. */
const pass: SelfCheckRun = async j => ({ ok: true, result: `PONG ${expectedSelfCheckHash(nonceOf(j.prompt))}` })
const fail = (reason: string): SelfCheckRun => async () => ({ ok: false, result: '', reason })

describe('self-check proves a real command ran', () => {
  const base = async () => ({ home: await temp(), version: '1.0.0', pause: async () => {}, now: () => 1 })
  test('the right hash passes', async () => { expect(await ensureSelfCheck({ ...await base(), run: pass })).toEqual({ ok: true }) })
  test('a guessed hash fails', async () => {
    expect(await ensureSelfCheck({ ...await base(), run: async () => ({ ok: true, result: 'PONG 0123456789abcdef' }) })).toMatchObject({ ok: false })
  })
  test('a bare PONG fails', async () => {
    expect(await ensureSelfCheck({ ...await base(), run: async () => ({ ok: true, result: 'PONG' }) })).toMatchObject({ ok: false })
  })
  test('SANDBOX-FAILED with a setgroups error gives the AppArmor reason', async () => {
    const r = await ensureSelfCheck({ ...await base(), run: async () => ({ ok: true, result: 'SANDBOX-FAILED bwrap: setgroups failed: Operation not permitted' }) })
    expect(r).toEqual({ ok: false, reason: 'the job sandbox cannot run commands: Linux user namespaces are restricted (AppArmor: apparmor_restrict_unprivileged_userns=1): bwrap: setgroups failed: Operation not permitted' })
  })
  test('SANDBOX-FAILED with another error gives the plain reason', async () => {
    const r = await ensureSelfCheck({ ...await base(), run: async () => ({ ok: true, result: 'SANDBOX-FAILED command not found' }) })
    expect(r).toEqual({ ok: false, reason: 'the job sandbox cannot run commands: command not found' })
  })
  test('the nonce differs between two checks', async () => {
    const seen: string[] = []
    const run: SelfCheckRun = async j => { seen.push(nonceOf(j.prompt)); return pass(j) }
    await ensureSelfCheck({ ...await base(), run })
    await ensureSelfCheck({ ...await base(), run })
    expect(seen).toHaveLength(2)
    expect(seen[0]).not.toBe(seen[1])
  })
})

describe('ensureSelfCheck', () => {
  test('pass: records it, is not paused, and a release already checked is not checked again', async () => {
    const home = await temp()
    let runs = 0
    const run: SelfCheckRun = async j => { runs++; expect(j.timeoutSec).toBe(120); expect(j.prompt).toContain(`printf %s ${nonceOf(j.prompt)} |`); return pass(j) }
    const base = { home, version: '12.90.0', run, pause: () => setWorkerPaused(home, true), now: () => 1000 }
    expect(await ensureSelfCheck(base)).toEqual({ ok: true })
    expect(await readSelfCheck(home)).toEqual({ version: '12.90.0', status: 'passed', at: 1000 })
    expect(await isWorkerPaused(home)).toBe(false)
    expect(await ensureSelfCheck(base)).toEqual({ ok: true })
    expect(runs).toBe(1)
    expect(selfCheckWords(await readSelfCheck(home))).toBe('self-check passed on v12.90.0')
    // A new release is checked again.
    await ensureSelfCheck({ ...base, version: '12.91.0' })
    expect(runs).toBe(2)
  })

  test('fail: pauses, says why and that nothing can be rolled back; a restart stays paused without running it again; resume checks anew', async () => {
    const home = await temp()
    let runs = 0
    const run: SelfCheckRun = async () => { runs++; return { ok: false, result: '', reason: 'claude exited 1: package too large' } }
    const base = { home, version: '12.90.0', run, pause: () => setWorkerPaused(home, true), now: () => 5 }
    expect(await ensureSelfCheck(base)).toEqual({ ok: false, reason: 'claude exited 1: package too large' })
    expect(await isWorkerPaused(home)).toBe(true)
    const words = selfCheckWords(await readSelfCheck(home))!
    expect(words).toContain('self-check failed on v12.90.0: claude exited 1: package too large')
    expect(words).toContain('no previous build')
    expect(words).toContain('seeyourai worker start')
    // Restarted onto the same release: still paused, not retried by itself.
    expect(await ensureSelfCheck(base)).toMatchObject({ ok: false })
    expect(runs).toBe(1)
    // The owner resumes: pause cleared, the failure forgotten, the check runs again (and now passes).
    await setWorkerPaused(home, false)
    expect(await isWorkerPaused(home)).toBe(false)
    expect(await readSelfCheck(home)).toBeNull()
    expect(await ensureSelfCheck({ ...base, run: pass })).toEqual({ ok: true })
    expect(runs).toBe(1)
  })

  test('a runner that throws, or answers something else, is a failure; resume leaves a pass alone', async () => {
    const home = await temp()
    const base = { home, version: '1.0.0', pause: async () => {}, now: () => 1 }
    expect(await ensureSelfCheck({ ...base, run: async () => { throw new Error('spawn ENOENT') } })).toEqual({ ok: false, reason: 'spawn ENOENT' })
    await clearSelfCheck(home)
    expect(await ensureSelfCheck({ ...base, run: async () => ({ ok: true, result: 'hello' }) })).toMatchObject({ ok: false, reason: expect.stringContaining('did not prove') })
    await clearSelfCheck(home)
    await ensureSelfCheck({ ...base, run: pass })
    await clearSelfCheck(home)
    expect((await readSelfCheck(home))?.status).toBe('passed')
  })
})

describe('the reason says when Claude Code is signed out or out of plan', () => {
  test('a login or plan problem is named as that, not as a bad release; other failures are left as they are', async () => {
    expect(explainReason('claude printed nothing; is it signed in / installed?')).toContain('signed out or out of plan')
    expect(explainReason('Claude usage limit reached')).toContain('not a bad release')
    expect(explainReason('Invalid API key · Please run /login')).toContain('sign in or check the plan')
    expect(explainReason('claude exited 1: package too large')).toBe('claude exited 1: package too large')
    const home = await temp()
    const r = await ensureSelfCheck({ home, version: '1.0.0', run: fail('Please run /login'), pause: async () => {} })
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('signed out or out of plan') })
  })
})

describe('the owner alert', () => {
  test('goes out once per worker and release, and is retried while there is no channel', async () => {
    const home = await temp()
    const sent: string[] = []
    const failed = { status: 'failed' as const, version: '12.90.0', reason: 'boom' }
    expect(await alertSelfCheckOnce(home, 'demo-worker', { status: 'passed', version: '12.90.0' }, async () => true)).toBe(false)
    expect(await alertSelfCheckOnce(home, 'demo-worker', failed, async () => false)).toBe(false)
    expect(await alertSelfCheckOnce(home, 'demo-worker', failed, async m => { sent.push(m); return true })).toBe(true)
    expect(await alertSelfCheckOnce(home, 'demo-worker', failed, async m => { sent.push(m); return true })).toBe(false)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('demo-worker')
    expect(sent[0]).toContain('self-check failed on v12.90.0: boom')
    // The next release failing is news again.
    expect(await alertSelfCheckOnce(home, 'demo-worker', { ...failed, version: '12.91.0' }, async m => { sent.push(m); return true })).toBe(true)
    expect(sent).toHaveLength(2)
  })

  test('the report carries the check; a malformed one is dropped, not the whole report', () => {
    const base: WorkerInfo = {
      version: '12.90.0', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 8, freeBytes: 4 }, disk: null,
      harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 1, collectedAt: 1,
    }
    expect(parseWorkerInfo({ ...base, selfCheck: { status: 'failed', version: '12.90.0', reason: 'x' } })?.selfCheck).toEqual({ status: 'failed', version: '12.90.0', reason: 'x' })
    expect(parseWorkerInfo({ ...base, selfCheck: { status: 'weird' } })).toMatchObject({ version: '12.90.0' })
    expect(parseWorkerInfo({ ...base, selfCheck: { status: 'weird' } })?.selfCheck).toBeUndefined()
  })
})

// --- the worker loop: nothing is claimed until the check is done ---
const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['127.0.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-worker', hostname: 'demo-worker', ips: ['100.64.0.2'] })
const net: Tailnet = {
  whois: async ip => [WORKER, PRIMARY].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self: WORKER, peers: [PRIMARY] }),
}
async function joinedHome(): Promise<string> {
  const home = await temp()
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'demo-worker', joinedAt: 0 }
  await mkdir(join(home, 'worker'), { recursive: true })
  await writeFile(primaryPath(home), JSON.stringify(file))
  return home
}

describe('a paused worker and what it still hears', () => {
  test('a failed self-check still hears update; an owner pause, and any other command, is refused as worker_paused', async () => {
    const home = await joinedHome()
    const primary = (await loadPrimary(home))!
    const deps = { tailnet: net, fetch: async () => Response.json({ ok: true }) }
    const n = 'a'.repeat(32)
    const update = { id: 'c-0000000000', kind: 'update' } as const
    const agent = { id: 'c-0000000001', kind: 'agent', agent: 'helperbot', action: 'stop' } as const
    await setWorkerPaused(home, true)
    // Paused by the owner (no failed self-check): update is refused as paused.
    await expect(authorizeWorkerCommand(home, primary, update, n, deps)).rejects.toBeInstanceOf(WorkerPausedError)
    await ensureSelfCheck({ home, version: '1.0.0', run: fail('boom'), pause: () => setWorkerPaused(home, true) })
    // Paused by a failed self-check: update gets past the pause (it fails only later, at the primary's proof).
    const err = await authorizeWorkerCommand(home, primary, update, n, deps).catch(e => e)
    expect(err).not.toBeInstanceOf(WorkerPausedError)
    // Anything else that would run work is still refused.
    await expect(authorizeWorkerCommand(home, primary, agent, n, deps)).rejects.toBeInstanceOf(WorkerPausedError)
  })
})

describe('the worker loop', () => {
  const workerOpts = (home: string, calls: string[], run: SelfCheckRun, extra: object = {}) => ({
    home, tailnet: net, waitS: 0, log: () => {}, botDirs: [], env: {}, userHome: home, now: () => 1, costBuckets: async () => ({}),
    pause: async () => {}, selfCheck: { run },
    fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      const path = new URL(url).pathname
      calls.push(path)
      if (path === '/api/worker/next') return Response.json({ error: 'refused', revoked: true }, { status: 401 })
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
    },
    ...extra,
  })

  test('no poll for work while the check runs; a pass then takes work', async () => {
    const home = await joinedHome()
    const calls: string[] = []
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    let during: string[] = []
    const run: SelfCheckRun = async j => { await Promise.resolve(); during = [...calls]; await gate; return pass(j) }
    const done = runWorker(workerOpts(home, calls, run))
    for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r))
    expect(during.filter(c => c === '/api/worker/next')).toEqual([])
    expect(calls.filter(c => c === '/api/worker/next')).toEqual([])
    release()
    expect(await done).toEqual({ stopped: 'revoked' })
    expect(calls).toContain('/api/worker/next')
    expect((await readSelfCheck(home))?.status).toBe('passed')
  })

  test('a failed check never polls for work, leaves the worker paused and holding; clearing the pause checks again and then takes work', async () => {
    const home = await joinedHome()
    const calls: string[] = []
    let runs = 0
    const run: SelfCheckRun = async j => { runs++; return runs === 1 ? { ok: false, result: '', reason: 'the job did not start' } : pass(j) }
    let held = 0
    // The hold's wait is injected: the next wait after `resume` is the owner clearing the pause (what `worker start` and the dashboard Resume do).
    let resume = false
    const pause = async () => { held++; if (resume) await setWorkerPaused(home, false); await new Promise(r => setTimeout(r, 1)) }
    const done = runWorker(workerOpts(home, calls, run, { pause }))
    for (let i = 0; i < 2000 && held < 2; i++) await new Promise(r => setTimeout(r, 2))
    expect(held).toBeGreaterThanOrEqual(2)
    expect(calls.filter(c => c === '/api/worker/next')).toEqual([])
    expect(await isWorkerPaused(home)).toBe(true)
    resume = true
    expect(await done).toEqual({ stopped: 'revoked' })
    expect(runs).toBe(2)
    expect(calls).toContain('/api/worker/next')
    expect((await readSelfCheck(home))?.status).toBe('passed')
  })

  test('updated out of a failed check: the new release passes, the pause that check set is lifted, and it takes work', async () => {
    const home = await joinedHome()
    const calls: string[] = []
    await ensureSelfCheck({ home, version: '0.0.0-older', run: fail('loaded more than it was asked to'), pause: () => setWorkerPaused(home, true) })
    expect(await isWorkerPaused(home)).toBe(true)
    const done = runWorker(workerOpts(home, calls, pass))
    expect(await done).toEqual({ stopped: 'revoked' })
    expect(await isWorkerPaused(home)).toBe(false)
    expect(calls).toContain('/api/worker/next')
  })

  test('the failure is kept on disk for the report', async () => {
    const home = await joinedHome()
    const calls: string[] = []
    const ac = new AbortController()
    const done = runWorker(workerOpts(home, calls, fail('the job did not start'), { signal: ac.signal, pause: () => new Promise(r => setImmediate(r)) }))
    for (let i = 0; i < 2000 && !await isWorkerPaused(home); i++) await new Promise(r => setTimeout(r, 2))
    ac.abort(); await done
    expect(await isWorkerPaused(home)).toBe(true)
    expect(JSON.parse(await readFile(join(home, 'worker', 'self-check.json'), 'utf8'))).toMatchObject({ status: 'failed', reason: 'the job did not start' })
  })

  test('the report carries the failed check to the primary', async () => {
    const home = await joinedHome()
    const bodies: WorkerInfo[] = []
    const calls: string[] = []
    const ac = new AbortController()
    const opts = workerOpts(home, calls, fail('boom'), { manage: { version: '12.90.0' }, signal: ac.signal, pause: () => new Promise(r => setImmediate(r)) })
    const f = opts.fetch
    const done = runWorker({ ...opts, fetch: async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname === '/api/worker/info') { bodies.push(JSON.parse(String(init?.body))); return Response.json({ ok: true }) }
      return f(url, init)
    } })
    // The report is sent in the background and collects the machine's real info first. The one sent at start can
    // already see the check 'running' (Linux collects faster than macOS); wait for the one sent after it failed.
    const failed = () => bodies.find(b => b.selfCheck?.status === 'failed')
    for (let i = 0; i < 2000 && !failed(); i++) await new Promise(r => setTimeout(r, 5))
    ac.abort(); await done
    expect(failed()?.selfCheck).toMatchObject({ status: 'failed', version: '12.90.0', reason: 'boom' })
  })
})
