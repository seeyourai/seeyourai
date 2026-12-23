// A small world for the helper and landing tests: an invented agent, a repo with a change in it, a job of the agent's on this
// computer, and its commits packed the way a worker packs them. Real git in temp folders, an injected clock, no network.

import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, loadAuth, saveAuth } from '../../src/access/auth-store.ts'
import type { PrCheckOpts } from '../../src/board/pr-checks.ts'
import { changeBoard, loadBoard } from '../../src/board/store.ts'
import { execCapture } from '../../src/lib/core/proc.ts'
import { readInbox } from '../../src/mail/store.ts'
import { remoteDefaultTip, safeGitArgs, type BundleGit } from '../../src/workers/job-bundle.ts'
import { createJobService } from '../../src/workers/job-files.ts'
import type { BrainLookup } from '../../src/workers/brain-lookup.ts'
import { copyHooks } from '../../src/workers/job-helper-start.ts'
import { createJobMail } from '../../src/workers/job-mail.ts'
import type { JobRouteOpts } from '../../src/workers/job-route-kit.ts'
import type { Job } from '../../src/workers/job-store.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../../src/workers/local-jobs.ts'
import { saveTrustedComputers } from '../../src/workers/trusted-computers.ts'
import { mkdtemp } from '../tmp.ts'
import type { StartOf } from '../../src/workers/job-landing.ts'

export const REPO = 'https://example.com/demo/app'

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await execCapture(['git', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd })
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

/** The worker's git without its sandbox (a sandbox cannot start inside the one these tests may run in). */
export const gitHere: BundleGit = (args, o) => execCapture(['git', ...safeGitArgs(), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate && o.cwd ? { GIT_DIR: join(o.cwd, '.git') } : {}) }, stdin: o.stdin, bytes: o.bytes, maxBytes: o.maxBytes })

export async function copiesWorld(o: { lookUp?: BrainLookup; prChecks?: PrCheckOpts } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-copies-'))
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(join(botDir, 'memory'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  const setBot = (more = '') => writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n${more}`)
  await setBot()
  await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), terminal: true })
  await saveLocalJobs(home, { enabled: true })
  await saveTrustedComputers(home, [LOCAL_WORKER])

  const src = join(home, 'src')
  await mkdir(src)
  await git(src, 'init', '-q')
  const commit = async (text: string) => { await writeFile(join(src, 'a.txt'), `${text}\n`); await git(src, 'add', '.'); await git(src, 'commit', '-q', '-m', text); return git(src, 'rev-parse', 'HEAD') }
  const base = await commit('first')
  /** The repo's remote: what is merged there, never the job's own commits. */
  const upstream = join(home, 'upstream.git')
  await git(home, 'clone', '-q', '--bare', src, upstream)

  const clock = { t: 1_800_000_000_000 }
  /** Stands in for `ps`, which a sandbox may forbid: a number per process, the same each time. */
  const starts = new Map<number, number | null>()
  const landing = { remoteTip: (cwd: string, id: string, signal?: AbortSignal) => remoteDefaultTip(cwd, id, signal, upstream), startOf: ((pid: number) => starts.has(pid) ? starts.get(pid)! : 1000) as StartOf }
  const jobs = createJobService({
    home, landing, authDirPath: authDir(home), now: () => clock.t, log: () => {}, localEnabled: async () => true,
    botDir: async b => (b === 'helperbot' ? botDir : null), mail: createJobMail({ home, botsDir: join(home, 'bots') }), ...(o.lookUp ? { lookUp: o.lookUp } : {}), ...(o.prChecks ? { prChecks: o.prChecks } : {}),
  })
  // No `botsDir`, as in the installed dashboard: the agents' files are then found under the home.
  const opts: JobRouteOpts = { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, now: () => clock.t, log: () => {} }
  jobs.bindCopies(copyHooks(opts))

  type J = { id: string; key: string }
  const claim = async (): Promise<J> => { const got = (await jobs.claimNext(LOCAL_WORKER, 0, 9))!; return { id: got.job.id, key: got.jobKey } }
  /** A repo job of the agent's, on a card of its own, claimed. */
  const start = async (o: Partial<Parameters<typeof jobs.create>[0]> = {}): Promise<J & { card: string }> => {
    await changeBoard(botDir, { action: 'add', title: 'A card' }, new Date(clock.t))
    const card = (await loadBoard(botDir, 'helperbot')).tasks.at(-1)!.id
    const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'do it', askedBy: 'helperbot', card: { bot: 'helperbot', id: card }, repo: REPO, timeoutSec: 3600, ...o })
    if (!made.ok) throw new Error(made.error)
    return { ...(await claim()), card }
  }
  const tool = (j: J, call: unknown) => jobs.tool(j.id, LOCAL_WORKER, j.key, call)
  /** What the job has committed, sent up as its worker does. */
  const pack = async (j: J, key = j.key, from = base) => {
    const file = join(home, `${j.id}.up`)
    await git(src, 'update-ref', `refs/heads/job/${j.id}`, 'HEAD')
    await git(src, 'bundle', 'create', file, `refs/heads/job/${j.id}`, '--not', from)
    return jobs.putPack(j.id, LOCAL_WORKER, key, { file }, 1, from)
  }
  const job = async (id: string): Promise<Job> => (await jobs.get(id))!
  const finish = (j: J, result: string, more: object = {}) => jobs.finish(j.id, LOCAL_WORKER, j.key, { status: 'done', result, exitCode: 0, ...more })
  /** Pack, start a helper, take it, and end it with these words. */
  const review = async (j: J, result: string, more: object = {}, from = base) => {
    const p = await pack(j, j.key, from)
    if (!p.ok) throw new Error(p.error)
    const r = await tool(j, { tool: 'helper', task: 'look at a.txt' })
    if (!r.ok) throw new Error(r.error)
    const h = await claim()
    await finish(h, result, more)
    return h
  }
  const notes = async (card: string) => { clock.t += 61_000; await jobs.sweepAll(); return JSON.stringify((await loadBoard(botDir, 'helperbot')).tasks.find(t => t.id === card)) }
  const inbox = async () => (await readInbox(home, 'helperbot')).map(m => `${m.subject ?? ''}\n${String(m.body ?? m.text)}`)
  return { home, botDir, src, upstream, landing, starts, base, commit, clock, jobs, opts, claim, start, tool, pack, job, finish, review, notes, inbox, setBot }
}
export type CopiesWorld = Awaited<ReturnType<typeof copiesWorld>>
