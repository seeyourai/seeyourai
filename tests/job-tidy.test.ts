// A computer's job folders clean up after themselves (src/workers/job-tidy.ts, job-heavy.ts): what goes, what never does, also
// while a job runs. Real git in throwaway folders, run without the sandbox (the test passes its own git).

import { describe, expect, test } from 'bun:test'
import { chmod, lstat, mkdir, readdir, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { safeGitArgs, type BundleGit } from '../src/workers/job-bundle.ts'
import { createJobGroups } from '../src/workers/job-groups.ts'
import { dropHeavy } from '../src/workers/job-heavy.ts'
import { jobSpaceCache, measureJobSpace } from '../src/workers/job-space.ts'
import { jobSpaceLines, parseJobSpace } from '../src/workers/job-space-view.ts'
import { leanKept, tidyKept } from '../src/workers/job-tidy.ts'
import { roomForAnotherJob, runWorker } from '../src/workers/worker-agent.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import { tidyBusy } from '../src/workers/worker-run-job.ts'
import { DEFAULT_CAPACITY, capacityHeader } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import type { PrimaryFile, RunDeps } from '../src/workers/worker-types.ts'
import { keepJobDir, keptRoot, removeJobDir } from '../src/workers/workspace.ts'
import { mkdtemp } from './tmp.ts'

const DAY = 24 * 60 * 60 * 1000
const there = (p: string) => lstat(p).then(() => true, () => false)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await execCapture(['git', '-c', 'gc.auto=0', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd })
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
const plainGit: BundleGit = (args, o) => execCapture(['git', ...safeGitArgs({ fileOk: false }), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate && o.cwd ? { GIT_DIR: join(o.cwd, '.git') } : {}) } })
const put = async (path: string, text = 'x') => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, text) }

/** A home with a jobs folder, and `job(id)`: a checkout with a commit nobody else has, heavy parts and a setup folder. */
async function world() {
  const home = await mkdtemp(join(tmpdir(), 'syai-tidy-'))
  await mkdir(join(home, 'jobs'))
  const job = async (id: string) => {
    const dir = join(home, 'jobs', id)
    await mkdir(dir)
    await git(dir, 'init', '-q')
    await put(join(dir, '.gitignore'), 'node_modules/\ndist/\nbuild/\nnotes/\n')
    await put(join(dir, 'src', 'work.ts'), 'the work')
    await put(join(dir, 'build', 'tracked.sh'), 'a tracked script')
    await git(dir, 'add', '.gitignore', 'src')
    await git(dir, 'add', '-f', 'build/tracked.sh')
    await git(dir, 'commit', '-q', '-m', 'work')
    await put(join(dir, 'node_modules', 'pkg', 'index.js'))
    await put(join(dir, 'web', 'node_modules', 'pkg', 'index.js'))
    await put(join(dir, 'dist', 'out.js'))
    await put(join(dir, 'notes', 'findings.md'), 'ignored, but not a tool\'s to make again')
    await put(join(dir, 'target', 'not-ignored.txt'), 'untracked and not ignored: work')
    await put(join(dir, '.seeyourai-setup', 'home', 'cache', 'big'))
    await put(join(dir, '.seeyourai-setup', 'setup.log'))
    await put(join(dir, '.seeyourai-tmp', 'scratch'))
    return dir
  }
  return { home, job }
}
/** The git work is whole: the commit is there, a fetch from another clone gets it, and no tracked file is gone. */
async function whole(dir: string) {
  expect(await git(dir, 'status', '--porcelain', '--untracked-files=no')).toBe('')
  const into = await mkdtemp(join(tmpdir(), 'syai-tidy-fetch-'))
  await git(into, 'clone', '-q', dir, 'copy')
  expect(await git(join(into, 'copy'), 'log', '--oneline')).toContain('work')
}

describe('a kept folder loses what can be made again, and nothing else', () => {
  test('ignored packages, build output and caches go; tracked, unignored and unknown files stay', async () => {
    const w = await world()
    const dir = await w.job('j-aaaaaaaaaa')
    expect((await dropHeavy(dir, { git: plainGit })).sort()).toEqual(['.seeyourai-setup/home', '.seeyourai-tmp', 'dist', 'node_modules', 'web/node_modules'])
    for (const p of ['src/work.ts', 'build/tracked.sh', 'notes/findings.md', 'target/not-ignored.txt', '.seeyourai-setup/setup.log']) expect([p, await there(join(dir, p))]).toEqual([p, true])
    await whole(dir)
  })

  test('a link is never followed, and a folder holding a repository of its own stays', async () => {
    const w = await world()
    const dir = await w.job('j-aaaaaaaaaa')
    const outside = await mkdtemp(join(tmpdir(), 'syai-tidy-out-'))
    await put(join(outside, 'node_modules', 'precious'))
    await symlink(join(outside, 'node_modules'), join(dir, 'web', 'dist'))
    await symlink(outside, join(dir, 'linked'))
    await mkdir(join(dir, 'node_modules', 'own'))
    await git(join(dir, 'node_modules', 'own'), 'init', '-q')
    const gone = await dropHeavy(dir, { git: plainGit })
    expect(gone).not.toContain('node_modules')
    expect(await there(join(dir, 'node_modules', 'pkg'))).toBe(true)
    expect(await there(join(outside, 'node_modules', 'precious'))).toBe(true)
  })

  test('when git cannot be asked, or the repository is not as git made it, everything of the repository stays', async () => {
    const w = await world()
    const dir = await w.job('j-aaaaaaaaaa')
    const broken: BundleGit = async () => ({ code: 127, stdout: '', stderr: 'no' })
    expect((await dropHeavy(dir, { git: broken })).filter(p => !p.startsWith('.seeyourai'))).toEqual([])
    await git(dir, 'config', 'core.fsmonitor', '/bin/true')
    expect((await dropHeavy(dir, { git: plainGit })).filter(p => !p.startsWith('.seeyourai'))).toEqual([])
    expect(await there(join(dir, 'node_modules'))).toBe(true)
  })

  test('only a kept folder of a job that neither runs nor waits, never a linked or unknown one, and its 3 days are not started again', async () => {
    const w = await world()
    const t = new Date(Date.now() - 2 * DAY)
    for (const id of ['j-runsrunsru', 'j-waitswaits', 'j-damagedrec', 'j-endedended', 'j-norecordno']) { await w.job(id); await keepJobDir(w.home, id, [], undefined, () => t.getTime()) }
    await writeFile(join(w.home, 'jobs', 'j-waitswaits.json'), '{"status":"queued"}')
    await writeFile(join(w.home, 'jobs', 'j-damagedrec.json'), '{"sta')
    await writeFile(join(w.home, 'jobs', 'j-endedended.json'), '{"status":"done"}')
    const kept = keptRoot(w.home)
    await put(join(kept, 'mine', 'node_modules', 'f'))
    const outside = await w.job('j-linktarget')
    await symlink(outside, join(kept, 'j-linklinkli'))
    await tidyKept({ home: w.home, botDirs: [], git: plainGit, busy: () => new Set(['j-runsrunsru']), log: () => {} })
    const has = async (id: string) => there(join(kept, id, 'node_modules'))
    expect([await has('j-runsrunsru'), await has('j-waitswaits'), await has('j-damagedrec'), await has('mine'), await there(join(outside, 'node_modules'))]).toEqual([true, true, true, true, true])
    expect([await has('j-endedended'), await has('j-norecordno')]).toEqual([false, false])
    expect(Math.abs((await stat(join(kept, 'j-endedended'))).mtimeMs - t.getTime())).toBeLessThan(2000)
    await whole(join(kept, 'j-endedended'))
    // Past its time it goes, unless it runs.
    await utimes(join(kept, 'j-runsrunsru'), new Date(Date.now() - 4 * DAY), new Date(Date.now() - 4 * DAY))
    await utimes(join(kept, 'j-norecordno'), new Date(Date.now() - 4 * DAY), new Date(Date.now() - 4 * DAY))
    await tidyKept({ home: w.home, botDirs: [], git: plainGit, busy: () => new Set(['j-runsrunsru']), log: () => {} })
    expect([await there(join(kept, 'j-runsrunsru')), await there(join(kept, 'j-norecordno'))]).toEqual([true, false])
    await leanKept({ home: w.home, botDirs: [join(kept, 'j-runsrunsru')], name: 'j-runsrunsru', git: plainGit, log: () => {} })
    expect(await has('j-runsrunsru')).toBe(true)
  })

  test('a folder with read-only folders in it is deleted like any other', async () => {
    const w = await world()
    await put(join(w.home, 'jobs', 'j-aaaaaaaaaa', 'cache', 'mod', 'f'))
    await chmod(join(w.home, 'jobs', 'j-aaaaaaaaaa', 'cache', 'mod'), 0o555)
    await chmod(join(w.home, 'jobs', 'j-aaaaaaaaaa', 'cache'), 0o555)
    expect(await removeJobDir(w.home, 'j-aaaaaaaaaa', [])).toEqual({ removed: true })
    expect(await there(join(w.home, 'jobs', 'j-aaaaaaaaaa'))).toBe(false)
  })
})

describe('the housekeeping of a computer that is not idle', () => {
  test('what ended jobs left goes; a running or written-down job, git work, a link and an unknown folder stay', async () => {
    const w = await world()
    const root = join(w.home, 'jobs')
    for (const id of ['j-runsrunsru', 'j-recordedre', 'j-leftleftle']) await put(join(root, id, 'f'))
    await w.job('j-gitworkgit')
    await put(join(root, 'mine', 'f'))
    const outside = await mkdtemp(join(tmpdir(), 'syai-tidy-out-'))
    await put(join(outside, 'precious'))
    await symlink(outside, join(root, 'j-linklinkli'))
    await put(join(root, '.package', 'j-leftleftle', 'f'))
    await put(join(root, '.package', 'j-runsrunsru', 'f'))
    const groups = createJobGroups({ dir: join(w.home, 'worker', 'job-pids'), log: () => {} })
    await put(join(w.home, 'worker', 'job-pids', 'j-recordedre.pid'), '999999')
    const d = { home: w.home, botDirs: [], env: {}, scanGit: plainGit, tmpBase: join(w.home, 'tmp') } as unknown as RunDeps
    await tidyBusy(d, () => {}, groups, () => new Set(['j-runsrunsru']), true)
    expect((await readdir(root)).sort()).toEqual(['.kept', '.package', 'j-linklinkli', 'j-recordedre', 'j-runsrunsru', 'mine'])
    expect(await readdir(join(root, '.package'))).toEqual(['j-runsrunsru'])
    expect(await readdir(keptRoot(w.home))).toEqual(['j-gitworkgit'])
    await whole(join(keptRoot(w.home), 'j-gitworkgit'))
    expect(await there(join(outside, 'precious'))).toBe(true)
    // Something else may hold a job here: no job folder is touched.
    await put(join(root, 'j-leftleftle', 'f'))
    await tidyBusy(d, () => {}, groups, () => new Set(), false)
    expect(await there(join(root, 'j-leftleftle'))).toBe(true)
  })

  test('a worker whose job never ends still clears what another job left, at its own timer', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-tidyw-'))
    await mkdir(join(home, 'worker'), { recursive: true })
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'nPrimary', name: 'demo-linux', joinedAt: 0 }
    await writeFile(primaryPath(home), JSON.stringify(file))
    const claude = join(home, 'claude')
    await writeFile(claude, `#!/bin/bash\nIFS= read -r task\necho '{"type":"system","subtype":"init","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.341"}'\nwhile [ ! -e ${JSON.stringify(join(home, 'go'))} ]; do sleep 0.05; done\necho '{"type":"result","subtype":"success","is_error":false,"result":"Over."}'\n`)
    await chmod(claude, 0o755)
    const node = (nodeId: string): TailnetNode => ({ nodeId, name: nodeId, ips: ['127.0.0.1'], user: 'u', online: true }) as unknown as TailnetNode
    const net = { whois: async () => node('nPrimary'), status: async () => ({ self: node('nWorker'), peers: [node('nPrimary')] }) } as unknown as Tailnet
    const header = capacityHeader({ ...DEFAULT_CAPACITY, auto: false, cap: 1 })
    let given = false
    let repeat = () => {}
    const ac = new AbortController()
    const done = runWorker({
      home, tailnet: net, claudeBin: claude, userHome: home, botDirs: [], toolServer: null, env: { PATH: process.env.PATH, HOME: home }, platform: 'darwin', tmpBase: join(home, 'tmp'),
      pause: () => new Promise(r => setTimeout(r, 5)), log: () => {}, waitS: 0, signal: ac.signal, costBuckets: async () => ({}), reportEvery: (fn: () => void) => { repeat = fn; return () => {} },
      fetch: (async (url: string) => {
        const { pathname } = new URL(url)
        const headers = { 'x-worker-slots': '1', 'x-worker-capacity': header }
        if (pathname === '/api/worker/next') {
          if (given) return new Response(null, { status: 204, headers })
          given = true
          return Response.json({ job: { id: 'j-longlonglo', prompt: 'x', jobKey: 'k', timeoutSec: 600 } }, { headers })
        }
        if (pathname === '/api/worker/commands/next') return new Response(null, { status: 204, headers })
        return Response.json({ ok: true, cancel: false })
      }) as never,
    } as never)
    const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 800 && !await ok(); i++) await new Promise(r => setTimeout(r, 10)); expect(await ok()).toBe(true) }
    try {
      const running = join(home, 'jobs', 'j-longlonglo')
      await until(() => there(running))
      await put(join(home, 'jobs', 'j-leftleftle', 'f'))
      repeat()
      await until(async () => !await there(join(home, 'jobs', 'j-leftleftle')))
      expect(await there(running)).toBe(true)
    } finally {
      await writeFile(join(home, 'go'), '')
      ac.abort()
      await done
    }
  })

  test('short of disk, a worker clears what it can before it says it has no room', async () => {
    let free = 5 * 1024 ** 3
    let made = 0
    const ask = (frees: number) => roomForAnotherJob({
      running: 1, slots: 3, capacity: DEFAULT_CAPACITY, starts: [], now: () => 0, log: () => {}, state: { diskSaid: false },
      freeDiskBytes: async () => free, makeRoom: async () => { made++; free += frees },
      machine: async () => ({ totalMemBytes: 64 * 1024 ** 3, availableMemBytes: 60 * 1024 ** 3, cores: 16, load1: 0, cpuBusy: 0 }),
    })
    expect(await ask(20 * 1024 ** 3)).toBe(true)
    free = 5 * 1024 ** 3
    expect(await ask(0)).toBe(false)
    expect(made).toBe(2)
  })
})

describe('what the job folders take', () => {
  test('running, kept and other are told apart, and only real folders are counted', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-space-'))
    const root = join(home, 'jobs')
    await put(join(root, 'j-runsrunsru', 'f'), 'x'.repeat(100))
    await put(join(root, '.package', 'j-runsrunsru', 'f'), 'x'.repeat(10))
    await put(join(root, '.kept', 'j-keptkeptke', 'f'), 'x'.repeat(30))
    await put(join(root, 'mine', 'f'), 'x'.repeat(5))
    await put(join(root, 'j-recordreco.json'), 'x'.repeat(1000))
    await put(join(home, 'repos', 'a', 'pack'), 'x'.repeat(7))
    await symlink(home, join(root, 'j-linklinkli'))
    const s = await measureJobSpace({ roots: [root], running: new Set(['j-runsrunsru']), copies: join(home, 'repos'), now: () => 1 })
    expect(s).toEqual({ running: { n: 1, bytes: 110 }, kept: { n: 1, bytes: 30 }, other: { n: 1, bytes: 5 }, bytes: 145, copiesBytes: 7, partial: false, measuredAt: 1 })
    expect(parseJobSpace(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(parseJobSpace({ bytes: 'many' })).toBeUndefined()
    const gb = 1024 ** 3
    expect(jobSpaceLines({ ...s, bytes: 12 * gb, running: { n: 2, bytes: 6 * gb }, kept: { n: 1, bytes: 3 * gb }, other: { n: 1, bytes: gb }, copiesBytes: 4 * gb })).toEqual([
      'Jobs folder: 12.0 GB (6.0 GB for 2 running jobs, 1.0 GB of other files). Repo copies: 4.0 GB.',
      'Kept: 1 folder (3.0 GB) with work that did not reach the main computer, for 3 days.',
    ])
    let n = 0
    const cache = jobSpaceCache(async () => { n++; return s }, { now: () => 0 })
    expect(cache.get()).toBeUndefined()
    await cache.settled()
    expect([cache.get(), n]).toEqual([s, 1])
    cache.stale()
    cache.get()
    await cache.settled()
    expect(n).toBe(2)
  })
})
