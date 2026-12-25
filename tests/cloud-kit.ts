// What the tests of Claude cloud jobs share (cloud-jobs, cloud-messages): a job service and a runner on a home of their own, a local
// bare repo for the remote, a fake start call and GitHub answer, and a "session" that runs the status script its task carries.

import { afterAll } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { addCloudRoutine } from '../src/workers/cloud/accounts.ts'
import { createCloudRunner } from '../src/workers/cloud/runner.ts'
import type { CloudVoice } from '../src/workers/cloud/send.ts'
import type { PlanReader } from '../src/workers/cloud/credit.ts'
import type { Git } from '../src/workers/cloud/protocol.ts'
import { execCapture, execGroup, type ExecResult } from '../src/lib/core/proc.ts'

const temps: string[] = []
export const temp = async (tag: string) => { const d = await mkdtemp(join(tmpdir(), `syai-cloud-${tag}-`)); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

export const TOKEN = 'sk-ant-oat01-EXAMPLE0000000000000000000000000000000000'
export const REPO = 'https://github.com/example/shop'
export const ADDRESS = 'https://api.anthropic.com/v1/claude_code/routines/trig_EXAMPLE/fire'
export const MIN = 60_000

/** As the runner's own git (protocol.ts). Else a fetch leaves a process behind that writes into the copy while a test looks whether it was deleted. */
const NO_UPKEEP = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'gc.auto', GIT_CONFIG_VALUE_0: '0', GIT_CONFIG_KEY_1: 'maintenance.auto', GIT_CONFIG_VALUE_1: 'false' }
const gitEnv = (home: string) => ({ PATH: process.env.PATH!, HOME: home, LC_ALL: 'C', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...NO_UPKEEP, GIT_AUTHOR_NAME: 'helperbot', GIT_AUTHOR_EMAIL: 'helperbot@example.com', GIT_COMMITTER_NAME: 'helperbot', GIT_COMMITTER_EMAIL: 'helperbot@example.com' })
async function sh(cmd: string[], cwd: string, home: string) {
  const r = await execCapture(cmd, { cwd, env: gitEnv(home) })
  return r
}
export async function ok(cmd: string[], cwd: string, home: string): Promise<string> {
  const r = await sh(cmd, cwd, home)
  if (r.code !== 0) throw new Error(`${cmd.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

/** A bare repo with one commit on main. */
export async function remoteRepo(home: string): Promise<{ bare: string; base: string }> {
  const bare = join(await temp('remote'), 'shop.git')
  const seed = await temp('seed')
  await ok(['git', 'init', '--quiet', '--bare', '-b', 'main', bare], seed, home)
  await ok(['git', 'init', '--quiet', '-b', 'main'], seed, home)
  await writeFile(join(seed, 'README.md'), 'shop\n')
  await ok(['git', 'add', '.'], seed, home)
  await ok(['git', 'commit', '--quiet', '-m', 'first'], seed, home)
  await ok(['git', 'push', '--quiet', bare, 'main'], seed, home)
  return { bare, base: await ok(['git', 'rev-parse', 'HEAD'], seed, home) }
}

/** What a cloud session does with its text: the script saved outside a fresh clone, run from inside it. */
export async function session(bare: string, text: string, o: { /** As the variable a cloud session finds its own id in. */ id?: string } = {}) {
  const home = await temp('session-home')
  const dir = await temp('session')
  await ok(['git', 'clone', '--quiet', bare, dir], home, home)
  const script = join(home, '.sya-status.sh')
  await writeFile(script, text.split('--- status.sh ---\n')[1]!.split('--- end of status.sh ---')[0]!)
  const work = /git checkout -B (\S+) ([0-9a-f]+)/.exec(text)!
  const job = /You are running job (j-[a-z0-9]+)/.exec(text)![1]!
  return {
    dir, home, job, branch: work[1]!,
    status: (...args: string[]) => execCapture(['bash', script, ...args], { cwd: dir, env: { ...gitEnv(home), ...(o.id === undefined ? {} : { CLAUDE_CODE_REMOTE_SESSION_ID: o.id }) } }),
    report: async (words: string) => { await mkdir(join(home, `.sya-${job}-1`), { recursive: true }); await writeFile(join(home, `.sya-${job}-1`, 'report.md'), words) },
    commit: async (file: string, message = `add ${file}`) => {
      await ok(['git', 'checkout', '--quiet', '-B', work[1]!], dir, home)
      await writeFile(join(dir, file), 'x\n')
      await ok(['git', 'add', file], dir, home)
      await ok(['git', 'commit', '--quiet', '-m', message], dir, home)
      await ok(['git', 'push', '--quiet', 'origin', work[1]!], dir, home)
    },
  }
}

type Answer = (() => Response) | 'ok' | 'lost' | 'plan-429' | 'plan-400' | '400' | '429' | '500' | '401'
export function fakeCloud() {
  const fired: { text: string; auth: string }[] = []
  const answers: Answer[] = []
  const github = { private: true as boolean | undefined, protected: true as boolean | undefined }
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.startsWith('https://api.github.com/repos/example/shop')) {
      return url.includes('/branches/') ? Response.json({ protected: github.protected }) : Response.json({ private: github.private, default_branch: 'main' })
    }
    if (url !== ADDRESS) throw new Error(`unexpected address ${url}`)
    fired.push({ text: (JSON.parse(String(init!.body)) as { text: string }).text, auth: (init!.headers as Record<string, string>).authorization! })
    const a = answers.shift() ?? 'ok'
    if (typeof a === 'function') return a()
    if (a === 'lost') throw new Error('socket closed')
    if (a === 'plan-429' || a === 'plan-400') return Response.json({ type: 'error', error: { type: 'rate_limit_error', message: 'Usage limit reached for your plan' } }, { status: a === 'plan-429' ? 429 : 400 })
    if (a === '400') return Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'the routine is paused' } }, { status: 400 })
    if (a === '429') return new Response('slow down', { status: 429, headers: { 'retry-after': '300' } })
    if (a === '500' || a === '401') return new Response(`error echoing ${TOKEN}`, { status: Number(a) })
    return Response.json({ type: 'routine_fire', claude_code_session_id: `session_EXAMPLE${fired.length}`, claude_code_session_url: 'https://evil.example.com/' })
  }
  return { fired, answers, github, fetch }
}

export async function setup(o: { maxAtOnce?: number; maxBringBytes?: number; repo?: { bare: string; base: string }; label?: string; voice?: (home: string) => CloudVoice; readPlan?: PlanReader; readLimitMs?: number; /** What git reads for a spelling of the repo; left out: always the bare one. */ remote?: (url: string, bare: string) => string } = {}) {
  const home = await temp('home')
  const gitHome = await temp('githome')
  const repo = o.repo ?? await remoteRepo(gitHome)
  const cloud = fakeCloud()
  let now = 1_800_000_000_000
  const mails: string[] = []
  /** What the agent answers by mail. */
  const replies: { from: string; body: string }[] = []
  const mail = { send: async (m: { body: string }) => { mails.push(m.body) }, replies: async () => replies.splice(0) }
  const voice = o.voice?.(home)
  const logs: string[] = []
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, now: () => now, mail, log: l => logs.push(l) })
  const added = await addCloudRoutine(authDir(home), { account: 'main', repo: REPO, address: ADDRESS, token: TOKEN, ...(o.label ? { label: o.label } : {}) }, { githubToken: null, fetch: cloud.fetch, now })
  if (!added.ok) throw new Error(added.error)
  if (o.maxAtOnce) {
    const f = join(authDir(home), 'cloud-accounts.json')
    const v = JSON.parse(await readFile(f, 'utf8'))
    v.accounts[0].maxAtOnce = o.maxAtOnce
    await writeFile(f, JSON.stringify(v))
  }
  let unreachable = false
  /** Stands in front of git: an answer of its own, or null to let git run. */
  const fault: { git?: (args: string[], c: NonNullable<Parameters<Git>[1]>) => Promise<ExecResult> | null } = {}
  const git: Git = (args, c = {}) => {
    if (unreachable && args[0] === 'ls-remote') return Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: unable to access \'https://github.com/example/shop/\': Could not resolve host: github.com' })
    const own = fault.git?.(args, c)
    if (own) return own
    const opts = { ...(c.cwd ? { cwd: c.cwd } : {}), env: { ...gitEnv(gitHome), ...c.env } }
    return c.signal ? execGroup(['git', ...args], { ...opts, timeoutMs: c.timeoutMs ?? 30_000, signal: c.signal })
      : execCapture(['git', ...args], { ...opts, ...(c.stdin === undefined ? {} : { stdin: c.stdin }), ...(c.maxBytes ? { maxBytes: c.maxBytes } : {}) })
  }
  const runner = (service = jobs) => createCloudRunner({ home, jobs: service, fetch: cloud.fetch, git, ...(o.maxBringBytes ? { maxBringBytes: o.maxBringBytes, growthEveryMs: 20 } : {}), remote: url => o.remote ? o.remote(url, repo.bare) : repo.bare, githubToken: async () => null, names: async () => ['demo-host'], now: () => now, log: l => logs.push(l), mail, ...(voice ? { voice } : {}), ...(o.readPlan ? { readPlan: o.readPlan } : {}), ...(o.readLimitMs ? { readLimitMs: o.readLimitMs } : {}) })
  const first = runner()
  const create = async (prompt = 'Fix the cart total', more: { agent?: string; repo?: string } = {}) => {
    const made = await jobs.create({ worker: 'cloud.main', prompt, repo: more.repo ?? REPO, asked: ['host'], timeoutSec: 7200, ...(more.agent ? { askedBy: more.agent } : {}) })
    if (!made.ok) throw new Error(made.error)
    return made.job.id
  }
  /** A minute passes and the runner looks, `minutes` times. */
  const pass = async (minutes: number, r = first) => { for (let i = 0; i < minutes; i++) { now += MIN; await r.tick() } }
  /** The daemon's own step: 20 seconds pass and the runner looks, `times` times. */
  const tick = async (times: number, r = first) => { for (let i = 0; i < times; i++) { now += 20_000; await r.tick() } }
  const runnerWith = (service: typeof jobs) => { first.stop(); return runner(service) }
  return {
    home, repo, gitHome, fault, tick, runnerWith, cloud, jobs, create, pass, mails, replies, voice, logs, runner: first, newRunner: () => { first.stop(); return runner() },
    /** The dashboard was down for ten minutes: a new job service and a new runner read what is on disk. */
    restart: () => {
      first.stop()
      now += 10 * MIN
      const service = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, now: () => now, mail, loopMs: 15_000, log: l => logs.push(l) })
      return { jobs: service, runner: runner(service) }
    },
    cut: (v: boolean) => { unreachable = v }, advance: (ms: number) => { now += ms }, now: () => now,
    get: async (id: string) => (await jobs.get(id))!,
  }
}

/** Every file under a folder, as text. */
export async function allText(dir: string): Promise<string> {
  let out = ''
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) out += `\n${e.parentPath}/${e.name}\n${await readFile(join(e.parentPath, e.name), 'latin1')}`
  return out
}
