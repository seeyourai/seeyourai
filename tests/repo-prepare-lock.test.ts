import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tryMachineLock } from '../src/lib/core/machine-lock.ts'
import { gitErrorLines, isLockError, prepareJobWorktree, repoCloneDir, withCloneLock, type GitExec } from '../src/workers/repo.ts'

let dir = ''
let src = ''
const sh = async (...a: string[]) => {
  const p = Bun.spawn(a, { stdout: 'pipe', stderr: 'pipe' })
  await p.exited
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'repo-lock-'))
  src = join(dir, 'origin')
  await mkdir(src)
  await sh('git', '-C', src, 'init', '-q', '-b', 'main')
  // No maintenance left running behind the commit: the clones below copy this folder's files.
  await sh('git', '-C', src, '-c', 'maintenance.auto=false', '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', 'commit', '-q', '--allow-empty', '-m', 'first')
  // Forty branches and tags in one git call: one call each was 80 processes, past the hook's time limit on a busy computer.
  const refs = Array.from({ length: 40 }, (_, i) => `create refs/heads/topic-${i} HEAD\ncreate refs/tags/v${i} HEAD\n`).join('')
  expect(await Bun.spawn(['git', '-C', src, 'update-ref', '--stdin'], { stdin: new Blob([refs]) }).exited).toBe(0)
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('jobs that start together on one repo', () => {
  test('all prepare, from a cold start and again from a warm copy', async () => {
    const home = join(dir, 'home')
    const run = (tag: string) => Promise.allSettled(Array.from({ length: 8 }, (_, i) => prepareJobWorktree({ home, jobDir: join(home, 'jobs', `${tag}${i}`), repo: src, allowLocal: true })))
    const cold = await run('c')
    expect(cold.map(r => r.status === 'rejected' ? String(r.reason) : 'ok')).toEqual(Array(8).fill('ok'))
    await sh('git', '-C', src, 'branch', 'later')
    const warm = await run('w')
    expect(warm.map(r => r.status === 'rejected' ? String(r.reason) : 'ok')).toEqual(Array(8).fill('ok'))
  }, 20_000) // sixteen real checkouts, one after another under the lock: that is the thing tested

  test('a lock whose holder was killed does not block', async () => {
    const copy = join(dir, 'copies', 'a')
    const mod = new URL('../src/lib/core/machine-lock.ts', import.meta.url).pathname
    const p = Bun.spawn([process.execPath, '-e', `const { tryMachineLock } = await import(${JSON.stringify(mod)}); if (!tryMachineLock(${JSON.stringify(`${copy}.lock`)})) process.exit(1); console.log('held'); await new Promise(r => setTimeout(r, 60000))`], { stdout: 'pipe', stderr: 'inherit' })
    const first = await p.stdout.getReader().read()
    expect(new TextDecoder().decode(first.value)).toContain('held')
    let waited = false
    const mine = withCloneLock(copy, { pollMs: 10, onWait: () => { waited = true } }, async () => 'mine')
    expect(waited).toBe(true)
    p.kill('SIGKILL')
    await p.exited
    expect(await mine).toBe('mine')
  })

  test('a live lock makes the second one wait, and a stop ends the wait', async () => {
    const copy = join(dir, 'copies', 'b')
    const order: string[] = []
    const first = withCloneLock(copy, { pollMs: 10 }, async () => { order.push('a start'); await new Promise(r => setTimeout(r, 100)); order.push('a end') })
    await new Promise(r => setTimeout(r, 20))
    const second = withCloneLock(copy, { pollMs: 10 }, async () => { order.push('b') })
    await Promise.all([first, second])
    expect(order).toEqual(['a start', 'a end', 'b'])
    const holder = withCloneLock(copy, { pollMs: 10 }, () => new Promise<void>(r => setTimeout(r, 150)))
    await new Promise(r => setTimeout(r, 20))
    const ac = new AbortController()
    const waiting = withCloneLock(copy, { pollMs: 10, signal: ac.signal }, async () => 'never')
    ac.abort()
    await expect(waiting).rejects.toThrow('no longer wanted')
    await holder
  })

  test('many at once still run one at a time', async () => {
    const copy = join(dir, 'copies', 'd')
    let inside = 0, most = 0
    await Promise.all(Array.from({ length: 20 }, () => withCloneLock(copy, { pollMs: 2 }, async () => { most = Math.max(most, ++inside); await new Promise(r => setTimeout(r, 3)); inside-- })))
    expect(most).toBe(1)
  })

  test('a lock error on the fetch is tried once more, and then passes', async () => {
    const home = join(dir, 'home-retry')
    let fetches = 0
    const exec: GitExec = async cmd => {
      if (cmd.includes('fetch') && cmd.includes('--prune')) {
        fetches++
        if (fetches === 1) return { code: 1, stdout: '', stderr: " * [new branch]      a -> origin/a\nerror: cannot lock ref 'refs/remotes/origin/a': Unable to create 'x.lock': File exists.\n" }
      }
      const p = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe', env: { ...process.env } })
      const [stdout, stderr] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
      return { code: await p.exited, stdout, stderr }
    }
    await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'j1'), repo: src, allowLocal: true, exec })
    await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'j2'), repo: src, allowLocal: true, exec })
    expect(fetches).toBe(3)
  })

  test('the fetch of the shared copy starts no maintenance in the background', async () => {
    const home = join(dir, 'home-trace')
    const trace = join(dir, 'trace.log')
    const exec: GitExec = async (cmd, opts = {}) => {
      const p = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...opts.env, GIT_TRACE: trace } })
      const [stdout, stderr] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
      return { code: await p.exited, stdout, stderr }
    }
    await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'j1'), repo: src, allowLocal: true, exec })
    await sh('git', '-C', src, 'branch', 'traced')
    await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'j2'), repo: src, allowLocal: true, exec })
    const log = await readFile(trace, 'utf8')
    expect(log).toContain('built-in: git fetch')
    expect(log.split('\n').filter(l => /maintenance run .*--detach|gc --auto .*--detach/.test(l) && !l.includes('--no-detach'))).toEqual([])
  })

  test('the shared copy is tidied, and copied for a job, only while its lock is held', async () => {
    const home = join(dir, 'home-tidy')
    const copy = repoCloneDir(home, src)
    const unlocked: string[] = []
    const exec: GitExec = async (cmd, opts = {}) => {
      if (cmd.includes(copy) && (cmd.includes('clone') || cmd.includes('maintenance'))) {
        const free = tryMachineLock(`${copy}.lock`)
        if (free) { free(); unlocked.push(cmd.join(' ')) }
      }
      const p = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, ...opts.env } })
      const [stdout, stderr] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
      return { code: await p.exited, stdout, stderr }
    }
    const packs = async () => (await readdir(join(copy, 'objects', 'pack'))).filter(f => f.endsWith('.pack')).length
    const commit = (m: string) => sh('git', '-C', src, '-c', 'maintenance.auto=false', '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', 'commit', '-q', '--allow-empty', '-m', m)
    await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'j1'), repo: src, allowLocal: true, exec })
    // Each fetch now keeps a pack of its own, and two packs are already more than git wants.
    await sh('git', '-C', copy, 'config', 'fetch.unpackLimit', '1')
    await sh('git', '-C', copy, 'config', 'gc.autoPackLimit', '1')
    for (const n of [2, 3]) {
      await commit(`more ${n}`)
      await prepareJobWorktree({ home, jobDir: join(home, 'jobs', `j${n}`), repo: src, allowLocal: true, exec })
    }
    expect(await packs()).toBe(1)
    expect(unlocked).toEqual([])
  })

  test('a failing fetch reports git\'s error line, not its new-branch output', async () => {
    const home = join(dir, 'home-fail')
    await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'ok'), repo: src, allowLocal: true })
    // Break the shared copy's remote so the real git fetch fails.
    await sh('git', '-C', repoCloneDir(home, src), 'remote', 'set-url', 'origin', join(dir, 'nowhere'))
    const err = await prepareJobWorktree({ home, jobDir: join(home, 'jobs', 'bad'), repo: src, allowLocal: true }).then(() => '', e => String(e))
    expect(err).toContain('git fetch failed')
    expect(err).toMatch(/fatal:/)
    expect(err).not.toContain('new branch')
  })

  test('error lines are picked out of git output', () => {
    const out = ' * [new branch]      topic-a -> origin/topic-a\n * [new tag]         v1 -> v1\nerror: cannot lock ref \'refs/remotes/origin/x\': is at A but expected B\n * [new tag]         v2 -> v2\n'
    expect(gitErrorLines(out)).toEqual(["error: cannot lock ref 'refs/remotes/origin/x': is at A but expected B"])
    expect(gitErrorLines('plain text')).toEqual(['plain text'])
    expect(gitErrorLines('Cloning into bare repository...\nHost key verification failed.\nfatal: no.')).toEqual(['Host key verification failed.', 'fatal: no.'])
    expect(gitErrorLines('From https://example.com/a\n   1a2b3c4..5d6e7f8  main -> origin/main\n ! [rejected] v1 -> v1 (would clobber existing tag)')).toEqual(['! [rejected] v1 -> v1 (would clobber existing tag)'])
    expect(isLockError("error: cannot lock ref 'x'")).toBe(true)
    expect(isLockError('fatal: repository not found')).toBe(false)
  })
})
