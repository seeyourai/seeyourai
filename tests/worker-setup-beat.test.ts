// A job's setup (clone, fetch, worktree, package) beats and speaks, so the primary never calls it disconnected.
// Fake git, a hand-driven beat and clock: no real sleeps, no network.

import type { JobLink, WorkerJobPayload } from '../src/workers/worker-types.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { chmod, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunDeps } from '../src/workers/worker-types'
import { gitEnv, hideUrlAuth, repoCloneDir, type GitExec } from '../src/workers/repo.ts'

const temps: string[] = []
const temp = async (tag: string) => { const d = await mkdtemp(join(tmpdir(), `syai-setup-${tag}-`)); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const REPO = 'git@github.com:org/app.git'
const tick = () => new Promise<void>(r => setTimeout(r, 0))

async function fakeChild(dir: string): Promise<string> {
  const p = join(dir, 'fake-sdk')
  await writeFile(p, `#!/bin/bash
cat >/dev/null
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"apiKeyHelper","claude_code_version":"2.1.337"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done.","total_cost_usd":0.01,"usage":{"input_tokens":1,"output_tokens":1}}'
`)
  await chmod(p, 0o755)
  return p
}

/** A fake git: the clone waits for `release`, or ends when setup is stopped. */
function setupRig(o: { cloneResult?: { code: number; stderr: string }; reportAnswer?: () => 'gone' | { cancel: boolean } } = {}) {
  const calls: { cmd: string[]; timeoutMs?: number }[] = []
  let releaseClone: (r: { code: number; stderr: string }) => void = () => {}
  let cloneStarted: () => void = () => {}
  const started = new Promise<void>(r => { cloneStarted = r })
  const clock = { t: 1_000_000 }
  let home = ''
  const gitExec: GitExec = async (cmd, opts) => {
    calls.push({ cmd, ...(opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) })
    const sub = cmd[1] === '-C' ? cmd[3] : cmd[1]
    if (sub === 'clone' && !cmd.includes('--bare')) return { code: 0, stdout: '', stderr: '' } // the job's own checkout
    if (sub === 'clone') {
      cloneStarted()
      const r = await new Promise<{ code: number; stderr: string }>(res => {
        releaseClone = res
        opts?.signal?.addEventListener('abort', () => res({ code: 130, stderr: 'stopped' }))
        if (o.cloneResult) res(o.cloneResult)
      })
      if (r.code === 0) { await mkdir(repoCloneDir(home, REPO), { recursive: true }); await writeFile(join(repoCloneDir(home, REPO), 'HEAD'), 'ref: refs/heads/main\n') }
      return { code: r.code, stdout: '', stderr: r.stderr }
    }
    if (sub === 'rev-parse' && cmd.includes('--short')) return { code: 0, stdout: 'abc1234def', stderr: '' }
    if (sub === 'rev-parse' || sub === 'symbolic-ref') return { code: sub === 'rev-parse' ? 0 : 1, stdout: '', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  const reports: { seq: number; events: unknown[] }[] = []
  const finished: Record<string, unknown>[] = []
  let beatFn: () => void = () => {}
  const link: JobLink = {
    report: async b => { reports.push(b); return o.reportAnswer ? o.reportAnswer() : { cancel: false } },
    finish: async b => { finished.push(b as never) },
  }
  const run = async (extra: Partial<WorkerJobPayload> = {}, dep: Partial<RunDeps> = {}) => {
    home = await temp('worker')
    const scratch = await temp('scratch')
    const child = await fakeChild(scratch)
    const d = {
      home, tailnet: {} as never, claudeBin: '/bin/true', userHome: scratch, botDirs: [], toolServer: null,
      env: { PATH: process.env.PATH, HOME: scratch }, jobSdk: [child], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0001', from: 'this computer' }),
      setupBeat: (fn: () => void) => { beatFn = fn; return () => { beatFn = () => {} } }, now: () => clock.t, gitExec, log: () => {}, ...dep,
    } as unknown as RunDeps
    const job: WorkerJobPayload = { id: 'j-setup001', prompt: 'say hi', timeoutSec: 600, jobKey: 'k', runner: 'agent-sdk', agent: 'helperbot', repo: REPO, ...extra }
    const done = runJob(job, link, d, () => {})
    return { done, home }
  }
  return { run, calls, reports, finished, started, beat: () => beatFn(), release: (r: { code: number; stderr: string }) => releaseClone(r), clock }
}

const texts = (reports: { events: unknown[] }[]) => reports.flatMap(r => r.events).map(e => (e as { text?: string }).text ?? '')

describe('setup beats and speaks', () => {
  test('a slow first clone keeps beating, says its steps, and the job still runs', async () => {
    const r = setupRig()
    const { done } = await r.run()
    await r.started
    const before = r.reports.filter(x => x.events.length === 0).length
    for (let i = 0; i < 6; i++) { r.clock.t += 20_000; r.beat(); await tick() } // two minutes of clone: well past the 60 s the primary waits
    expect(r.reports.filter(x => x.events.length === 0).length).toBeGreaterThanOrEqual(before + 6)
    const seqs = r.reports.map(x => x.seq)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b)) // batch numbers only go up
    expect(new Set(seqs).size).toBe(seqs.length)
    r.release({ code: 0, stderr: '' })
    expect(await done).toBe('ok')
    const said = texts(r.reports)
    expect(said).toContain('Fetching git@github.com:org/app.git (first time: a full clone)')
    expect(said).toContain('Fetched in 120 s')
    expect(said.some(t => /^Checked out the default branch at abc1234/.test(t))).toBe(true)
    expect(r.finished[0]).toMatchObject({ status: 'done' })
    // The clone and fetch got their own generous limit, apart from the job's 600 s.
    expect(r.calls.find(c => c.cmd[1] === 'clone')?.timeoutMs).toBe(15 * 60_000)
  })

  // Word for word what git prints: its two lines of advice came last and pushed the cause out.
  const ADVICE = 'fatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n'
  for (const [what, cause, repo, says] of [
    ['a host it does not know', 'Host key verification failed.', 'git@git.example.com:demo/app.git', '`ssh -T git@git.example.com`'],
    ['the same, for a URL whose host is no plain name', 'Host key verification failed.', 'ssh://git@$(demo)/app.git', 'known_hosts'],
    ['a key it is not given access with', 'git@git.example.com: Permission denied (publickey).', 'git@git.example.com:demo/app.git', 'its own git credentials or ssh key for this repo'],
  ] as const) test(`git over SSH says why it failed: ${what}`, async () => {
    const r = setupRig({ cloneResult: { code: 128, stderr: `Cloning into bare repository 'x'...\n${cause}\n${ADVICE}` } })
    const { done } = await r.run({ repo })
    await done
    const reason = (r.finished[0] as { reason?: string }).reason ?? ''
    expect(reason).toContain(cause)
    expect(reason).toContain(says)
    expect(reason).not.toContain('correct access rights')
    if (repo.includes('$(')) expect(reason).not.toContain('ssh -T')
  })

  test('a git failure is the reason, not "disconnected"; secrets in the URL are hidden', async () => {
    const r = setupRig({ cloneResult: { code: 128, stderr: 'Cloning into bare repository...\nHost key verification failed.\nfatal: Could not read from remote repository.' } })
    const { done, home } = await r.run({ repo: 'https://user:tok3n@github.com/org/app.git' })
    expect(await done).toBe('ok')
    const f = r.finished[0] as { status: string; result: string; reason?: string }
    expect(f.status).toBe('failed')
    expect(f.reason).toContain('git clone failed')
    expect(f.reason).toContain('Host key verification failed')
    expect(JSON.stringify(f)).not.toContain('tok3n')
    expect(JSON.stringify(r.reports)).not.toContain('tok3n')
    expect(await readdir(join(home, 'jobs')).catch(() => [])).toEqual([])
  })

  test('a job allowed a host that resolves to this computer fails before anything is set up', async () => {
    const r = setupRig()
    const { done, home } = await r.run({ allowHosts: ['sneaky.example.com'] }, { resolveHost: async () => ['127.0.0.1'] })
    expect(await done).toBe('ok')
    const f = r.finished[0] as { status: string; result: string }
    expect(f.status).toBe('failed')
    expect(f.result).toContain('sneaky.example.com')
    expect(f.result).toContain('127.0.0.1')
    expect(r.calls).toEqual([]) // no git ran
    expect(await readdir(join(home, 'jobs')).catch(() => [])).toEqual([])
  })

  test('a clone past its own limit fails with a clear message', async () => {
    const r = setupRig({ cloneResult: { code: 124, stderr: 'timed out after 1 min' } })
    const { done } = await r.run({}, { checkoutTimeoutMs: 60_000 })
    await done
    expect((r.finished[0] as { reason: string }).reason).toContain('git clone timed out after 1 min')
    expect(r.calls.find(c => c.cmd[1] === 'clone')?.timeoutMs).toBe(60_000)
  })

  test('a job the primary already failed stops setup and cleans up, without finishing it', async () => {
    let gone = false
    const r = setupRig({ reportAnswer: () => (gone ? 'gone' : { cancel: false }) })
    const { done, home } = await r.run()
    await r.started
    gone = true
    r.beat()
    expect(await done).toBe('ok')
    expect(r.finished).toEqual([])
    expect(r.calls.some(c => c.cmd.includes('--no-hardlinks'))).toBe(false) // nothing further was set up
    expect(await readdir(join(home, 'jobs')).catch(() => [])).toEqual([])
  })
})

describe('git never prompts', () => {
  test('no terminal prompt, ssh in batch mode, and the worker\'s own ssh command is kept', () => {
    expect(gitEnv({})).toMatchObject({ LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' })
    expect(gitEnv({ GIT_SSH_COMMAND: 'ssh -i /k/id' }).GIT_SSH_COMMAND).toBe('ssh -i /k/id -o BatchMode=yes')
    expect(gitEnv({ GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }).GIT_SSH_COMMAND).toBe('ssh -o BatchMode=yes')
    expect(gitEnv({}).GIT_SSH_COMMAND).not.toContain('StrictHostKeyChecking')
    expect(hideUrlAuth('fatal: https://u:p@example.com/x failed')).toBe('fatal: https://***@example.com/x failed')
  })
})
