import { test, expect, describe, setDefaultTimeout } from 'bun:test'
import { rm, mkdir, writeFile, readFile, readdir, lstat, readlink, rename, symlink, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/core/proc.ts'
import { makeLogger } from '../src/lib/core/log.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import type { BotProvider } from '../src/harness/claude-code/local-model.ts'
import { autosync, currentHeld, pushWithRebase, watchdogSyncRepo } from '../src/brain/sync.ts'
import { addAllExcluding } from '../src/lib/core/git.ts'
import { provisionAgentFolder, provisionHooks, provisionMcpApproval, provisionSkills, provisionTelegramEnv, provisionTelegramInstructions, provisionTelegramPluginOff, provisionTelegramServer } from '../src/commands/bot-folder.ts'
import { mkdtemp } from './tmp'
import { syncContext } from '../src/commands/sync-context.ts'

// Each test is a whole sync against real repos, dozens of git processes one after another: several seconds on a busy
// computer, so bun's 5 s is too short. The same limit as `bun run test`.
setDefaultTimeout(20_000)

async function git(dir: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return execCapture(['git', '-C', dir, ...args])
}

async function initBare(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const r = await git(dir, ['init', '--bare', '--initial-branch=main'])
  expect(r.code).toBe(0)
}

/** A commit identity, written straight into the repo's config: three `git config` processes per repo otherwise. */
async function identify(dir: string): Promise<void> {
  await appendFile(join(dir, '.git', 'config'), '[user]\n\temail = test@example.com\n\tname = Test\n[commit]\n\tgpgsign = false\n')
}

async function initClone(origin: string, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const r = await execCapture(['git', 'clone', '--quiet', origin, dir])
  expect(r.code).toBe(0)
  await identify(dir)
}

async function commitAll(dir: string, message: string): Promise<void> {
  await git(dir, ['add', '-A', '--', '.'])
  const r = await git(dir, ['commit', '-m', message, '--quiet'])
  expect(r.code).toBe(0)
}

// A working repo wired to `origin` via `git init` + `remote add` — NOT a clone.
// The key difference from initClone(): the local branch has NO upstream
// tracking configured, mirroring a real bot brain created with `git init`
// (or one whose tracking was never set). A bare `git push` fails here.
async function initNoUpstream(origin: string, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  expect((await git(dir, ['init', '--initial-branch=main'])).code).toBe(0)
  await identify(dir)
  expect((await git(dir, ['remote', 'add', 'origin', origin])).code).toBe(0)
}

let counter = 0
async function tempDir(): Promise<string> {
  counter += 1
  return mkdtemp(join(tmpdir(), `syai-sync-${counter}-`))
}

describe('pushWithRebase / autosync / watchdogSyncRepo (real temp git repos)', () => {
  test('pushWithRebase: clean push with nothing to rebase against returns 0', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const work = join(root, 'work')
      await initBare(origin)
      await initClone(origin, work)
      await writeFile(join(work, 'a.txt'), 'hello\n')
      await commitAll(work, 'initial')

      const ctx = makeTestCtx('push-clean', { botDir: work, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))

      const result = await pushWithRebase(syncContext(ctx), log)
      expect(result).toBe(0)

      const r = await git(origin, ['log', '--oneline', '-1'])
      expect(r.stdout).toContain('initial')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a push the remote keeps refusing tells the owner once, by name and computer', async () => {
    const root = await tempDir()
    try {
      const work = join(root, 'work')
      const origin = join(root, 'origin.git')
      await initBare(origin)
      await initClone(origin, work)
      await writeFile(join(work, 'first'), '1')
      await commitAll(work, 'initial')
      await git(work, ['push', '-q', 'origin', 'HEAD'])
      // It answers, and refuses every push.
      await writeFile(join(origin, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
      const stateDir = join(root, 'state')
      await mkdir(stateDir)
      const told: string[] = []
      const ctx = syncContext(makeTestCtx('helperbot', { botDir: work, gitSync: 'auto', stateDir }))
      const notice = { ...ctx.notice, hostName: async () => 'demo-host', notify: async (m: string) => { told.push(m); return true } }
      // Nobody for half an hour of it; then, with no Steward here, the owner, once.
      let at = Date.now()
      for (const [f, later] of [['a', 0], ['b', 31 * 60_000], ['c', 60_000]] as const) {
        await writeFile(join(work, f), f)
        at += later
        await autosync({ ...ctx, notice }, async () => {}, () => at)
        if (f === 'a') expect(told).toHaveLength(0)
      }
      expect(told).toHaveLength(1)
      expect(told[0]).toContain('FAILING')
      expect(told[0]).toContain('helperbot')
      expect(told[0]).toContain('demo-host')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('an origin that is lost is a failure, not a choice', async () => {
    const root = await tempDir()
    try {
      const work = join(root, 'work')
      const origin = join(root, 'origin.git')
      await git(root, ['init', '--bare', '-q', origin])
      await initNoUpstream(origin, work)
      const state = async (name: string) => {
        const stateDir = join(root, name)
        await mkdir(stateDir)
        const ctx = makeTestCtx('lost-remote', { botDir: work, gitSync: 'auto', stateDir })
        return { ctx, failed: () => Bun.file(join(stateDir, 'PUSH_FAILED')).exists() }
      }
      const lines: string[] = []
      const log = async (m: string) => void lines.push(m)
      const change = (n: string) => writeFile(join(work, 'f'), n)

      // Seen with one, by a tick alone or a watchdog alone.
      const had: [Awaited<ReturnType<typeof state>>, typeof autosync][] = [[await state('tick'), autosync], [await state('watchdog'), watchdogSyncRepo]]
      for (const [i, [s, sync]] of had.entries()) {
        await change(`here${i}`)
        await sync(syncContext(s.ctx), log)
        expect(await s.failed()).toBe(false)
      }
      await git(work, ['remote', 'remove', 'origin'])
      for (const [i, [s, sync]] of had.entries()) {
        await change(`lost${i}`)
        await sync(syncContext(s.ctx), log)
        expect(await s.failed()).toBe(true)
      }
      // Never looked at before, but its branch still follows one.
      await git(work, ['config', 'branch.main.remote', 'origin'])
      const fresh = await state('fresh')
      await change('3')
      await autosync(syncContext(fresh.ctx), log)
      expect(await fresh.failed()).toBe(true)
      await git(work, ['config', '--unset', 'branch.main.remote'])
      await git(work, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
      const refs = await state('refs')
      await change('4')
      await autosync(syncContext(refs.ctx), log)
      expect(await refs.failed()).toBe(true)
      expect(lines.join()).not.toContain('no origin remote')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a pull by URL, or git failing once, does not make it one that had an origin', async () => {
    const root = await tempDir()
    const path = process.env.PATH
    try {
      const work = join(root, 'work')
      const other = join(root, 'other.git')
      await git(root, ['init', '--bare', '-q', other])
      await initNoUpstream(other, work)
      await writeFile(join(work, 'f'), '1')
      await git(work, ['add', '.'])
      await git(work, ['commit', '-qm', 'one'])
      await git(work, ['push', '-q', other, 'HEAD:main'])
      await git(work, ['remote', 'remove', 'origin'])
      expect((await git(work, ['pull', '-q', other, 'main'])).code).toBe(0)
      expect(Bun.file(join(work, '.git', 'FETCH_HEAD')).size).toBeGreaterThan(0)
      const stateDir = join(root, 'state')
      await mkdir(stateDir)
      const ctx = makeTestCtx('pulled', { botDir: work, gitSync: 'auto', stateDir })
      const there = (f: string) => Bun.file(join(stateDir, f)).exists()
      const log = async () => {}
      await writeFile(join(work, 'f'), '2')
      await autosync(syncContext(ctx), log)
      expect([await there('NO_REMOTE'), await there('PUSH_FAILED')]).toEqual([true, false])
      // A git whose `remote` fails.
      const bin = join(root, 'bin')
      await mkdir(bin)
      await writeFile(join(bin, 'git'), `#!/bin/sh\n[ "$3" = remote ] && exit 128\nexec ${Bun.which('git')} "$@"\n`, { mode: 0o755 })
      process.env.PATH = `${bin}:${path}`
      await writeFile(join(work, 'f'), '3')
      await autosync(syncContext(ctx), log)
      process.env.PATH = path
      expect(await there('HAD_REMOTE')).toBe(false)
      await writeFile(join(work, 'f'), '4')
      await autosync(syncContext(ctx), log)
      expect(await there('PUSH_FAILED')).toBe(false)
    } finally {
      process.env.PATH = path
      await rm(root, { recursive: true, force: true })
    }
  })

  test('no origin: committed, said once in the log, no push and no alarm', async () => {
    const root = await tempDir()
    try {
      const work = join(root, 'work')
      await initNoUpstream('unused', work)
      await git(work, ['remote', 'remove', 'origin'])
      const stateDir = join(root, 'state')
      await mkdir(stateDir)
      const ctx = makeTestCtx('no-remote', { botDir: work, gitSync: 'auto', stateDir })
      await writeFile(join(ctx.stateDir, 'PUSH_FAILED'), 'from before')
      const lines: string[] = []
      const log = async (m: string) => void lines.push(m)
      for (const f of ['a', 'b']) {
        await writeFile(join(work, f), f)
        await watchdogSyncRepo(syncContext(ctx), log)
        await writeFile(join(work, f), f + f)
        await autosync(syncContext(ctx), log)
      }
      expect((await git(work, ['rev-list', '--count', 'HEAD'])).stdout.trim()).toBe('4')
      expect(lines.filter(l => l.includes('no origin remote'))).toHaveLength(1)
      expect(lines.filter(l => /FAIL|fail|rejected|push ok/.test(l))).toEqual([])
      expect(await Bun.file(join(ctx.stateDir, 'PUSH_FAILED')).exists()).toBe(false)
      // A remote that is there and fails is still loud.
      await git(work, ['remote', 'add', 'origin', join(root, 'nowhere.git')])
      await watchdogSyncRepo(syncContext({ ...ctx, notifyCmd: undefined }), log)
      expect(lines.join('\n')).toContain('FAILED at restart')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('pushWithRebase: rejected push rebases onto non-conflicting remote change and succeeds', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const workA = join(root, 'workA')
      const workB = join(root, 'workB')
      await initBare(origin)
      await initClone(origin, workA)
      await writeFile(join(workA, 'shared.txt'), 'base\n')
      await commitAll(workA, 'base commit')
      await git(workA, ['push', '--quiet', 'origin', 'main'])

      // workB clones after the base commit, then advances origin independently.
      await initClone(origin, workB)
      await writeFile(join(workB, 'from-b.txt'), 'b was here\n')
      await commitAll(workB, 'commit from B')
      const pushB = await git(workB, ['push', '--quiet', 'origin', 'main'])
      expect(pushB.code).toBe(0)

      // workA makes its own local commit without having fetched B's push yet.
      await writeFile(join(workA, 'from-a.txt'), 'a was here\n')
      await commitAll(workA, 'commit from A')

      const ctx = makeTestCtx('push-rebase-ok', { botDir: workA, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))

      const result = await pushWithRebase(syncContext(ctx), log)
      expect(result).toBe(0)

      const r = await git(origin, ['log', '--oneline'])
      expect(r.stdout).toContain('commit from A')
      expect(r.stdout).toContain('commit from B')
      expect(await Bun.file(join(ctx.stateDir, 'RECONCILE_NEEDED')).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('pushWithRebase: same-line conflict aborts rebase and flags RECONCILE_NEEDED', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const workA = join(root, 'workA')
      const workB = join(root, 'workB')
      await initBare(origin)
      await initClone(origin, workA)
      await writeFile(join(workA, 'shared.txt'), 'line one\n')
      await commitAll(workA, 'base commit')
      await git(workA, ['push', '--quiet', 'origin', 'main'])

      await initClone(origin, workB)
      await writeFile(join(workB, 'shared.txt'), 'line one, edited by B\n')
      await commitAll(workB, 'edit from B')
      const pushB = await git(workB, ['push', '--quiet', 'origin', 'main'])
      expect(pushB.code).toBe(0)

      // workA edits the SAME line without having fetched B's push yet.
      await writeFile(join(workA, 'shared.txt'), 'line one, edited by A\n')
      await commitAll(workA, 'edit from A')

      const ctx = makeTestCtx('push-rebase-conflict', { botDir: workA, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))

      const result = await pushWithRebase(syncContext(ctx), log)
      expect(result).toBe(2)

      expect(await Bun.file(join(ctx.stateDir, 'RECONCILE_NEEDED')).exists()).toBe(true)
      const flagContent = await readFile(join(ctx.stateDir, 'RECONCILE_NEEDED'), 'utf8')
      expect(flagContent.trim().length).toBeGreaterThan(0)

      // Rebase must have been aborted — working tree left clean, not mid-rebase.
      const status = await git(workA, ['status', '--porcelain=v1', '-b'])
      expect(status.stdout).not.toContain('rebase')
      const rebaseDirCheck = await git(workA, ['rev-parse', '--git-path', 'rebase-merge'])
      const exists = await Bun.file(rebaseDirCheck.stdout).exists()
      expect(exists).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('autosync: no local changes -> no commit created, no lock artifacts left', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const work = join(root, 'work')
      await initBare(origin)
      await initClone(origin, work)
      await writeFile(join(work, 'a.txt'), 'hello\n')
      await commitAll(work, 'initial')
      await git(work, ['push', '--quiet', 'origin', 'main'])

      const before = await git(work, ['rev-parse', 'HEAD'])

      const ctx = makeTestCtx('autosync-clean', { botDir: work, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))
      await autosync(syncContext(ctx), log)

      const after = await git(work, ['rev-parse', 'HEAD'])
      expect(after.stdout).toBe(before.stdout)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('autosync: local changes get committed and pushed', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const work = join(root, 'work')
      await initBare(origin)
      await initClone(origin, work)
      await writeFile(join(work, 'a.txt'), 'hello\n')
      await commitAll(work, 'initial')
      await git(work, ['push', '--quiet', 'origin', 'main'])

      await writeFile(join(work, 'memory.md'), 'the agent learned something\n')

      const ctx = makeTestCtx('autosync-dirty', { botDir: work, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))
      await autosync(syncContext(ctx), log)

      const log1 = await git(work, ['log', '-1', '--pretty=%s'])
      expect(log1.stdout).toContain('autosync-dirty: autosync')

      const originLog = await git(origin, ['log', '-1', '--pretty=%s'])
      expect(originLog.stdout).toBe(log1.stdout)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('autosync: the state dir is never committed, even with no .gitignore in the brain', async () => {
    const root = await tempDir()
    try {
      const work = join(root, 'work')
      await initBare(join(root, 'origin.git'))
      await initClone(join(root, 'origin.git'), work)
      const ctx = await resolveBotContext({
        selfHarnessDir: root, botDirArg: work, botNameOverride: 'state-dir',
        env: { SEEYOURAI_HOME: join(root, 'home') },
      })
      await writeFile(ctx.logFile, 'a line a minute\n')
      await writeFile(join(work, 'note.md'), 'hello\n')
      await autosync(syncContext(ctx), makeLogger(join(root, 'test.log')))
      const files = await git(work, ['ls-tree', '-r', '--name-only', 'HEAD'])
      expect(files.stdout.trim()).toBe('note.md')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('autosync: skips entirely when RECONCILE_INPROGRESS is present', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const work = join(root, 'work')
      await initBare(origin)
      await initClone(origin, work)
      await writeFile(join(work, 'a.txt'), 'hello\n')
      await commitAll(work, 'initial')
      await git(work, ['push', '--quiet', 'origin', 'main'])
      await writeFile(join(work, 'dirty.txt'), 'uncommitted\n')

      const ctx = makeTestCtx('autosync-inprogress', { botDir: work, gitSync: 'auto' })
      await mkdir(ctx.stateDir, { recursive: true })
      await writeFile(join(ctx.stateDir, 'RECONCILE_INPROGRESS'), 'x')
      const log = makeLogger(join(ctx.stateDir, 'test.log'))

      const before = await git(work, ['rev-parse', 'HEAD'])
      await autosync(syncContext(ctx), log)
      const after = await git(work, ['rev-parse', 'HEAD'])
      expect(after.stdout).toBe(before.stdout)

      const status = await git(work, ['status', '--porcelain'])
      expect(status.stdout).toContain('dirty.txt')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('watchdogSyncRepo: commits local changes, rebases onto origin, and pushes unconditionally', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const workA = join(root, 'workA')
      const workB = join(root, 'workB')
      await initBare(origin)
      await initClone(origin, workA)
      await writeFile(join(workA, 'shared.txt'), 'base\n')
      await commitAll(workA, 'base commit')
      await git(workA, ['push', '--quiet', 'origin', 'main'])

      await initClone(origin, workB)
      await writeFile(join(workB, 'from-b.txt'), 'b\n')
      await commitAll(workB, 'commit from B')
      await git(workB, ['push', '--quiet', 'origin', 'main'])

      // workA is behind (hasn't fetched B) and has an uncommitted local edit.
      await writeFile(join(workA, 'from-a.txt'), 'a\n')

      const ctx = makeTestCtx('watchdog-sync-ok', { botDir: workA, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))
      await watchdogSyncRepo(syncContext(ctx), log)

      const status = await git(workA, ['status', '--porcelain'])
      expect(status.stdout).toBe('')

      const originLog = await git(origin, ['log', '--oneline'])
      expect(originLog.stdout).toContain('watchdog-sync-ok: sync')
      expect(originLog.stdout).toContain('commit from B')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('watchdogSyncRepo: pushes a branch with NO upstream configured (regression: bare `git push` fails there)', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const work = join(root, 'work')
      await initBare(origin)
      await initNoUpstream(origin, work)
      await writeFile(join(work, 'memory.md'), 'agent learned a thing\n')
      await commitAll(work, 'alphabot: sync of new memory')

      // Sanity: a BARE push really does fail on this repo — proving the fix
      // (explicit `origin <branch>`) is load-bearing, not cosmetic.
      const bare = await git(work, ['push', '--quiet'])
      expect(bare.code).not.toBe(0)
      expect(bare.stderr).toContain('no upstream')

      const ctx = makeTestCtx('watchdog-no-upstream', { botDir: work, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))
      await watchdogSyncRepo(syncContext(ctx), log)

      // The commit must have reached origin, and no failure marker left behind.
      const originLog = await git(origin, ['log', '--oneline'])
      expect(originLog.stdout).toContain('alphabot: sync of new memory')
      expect(await Bun.file(join(ctx.stateDir, 'PUSH_FAILED')).exists()).toBe(false)
      const logText = await readFile(join(ctx.stateDir, 'test.log'), 'utf8')
      expect(logText).toContain('push ok')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('watchdogSyncRepo: a genuinely failing push writes the loud PUSH_FAILED marker', async () => {
    const root = await tempDir()
    try {
      // origin points at a path that does not exist — every push (and fetch)
      // against it fails. Stands in for auth failure / unreachable remote.
      const origin = join(root, 'does-not-exist.git')
      const work = join(root, 'work')
      await initNoUpstream(origin, work)
      await writeFile(join(work, 'memory.md'), 'unsyncable memory\n')
      await commitAll(work, 'alphabot: sync that cannot push')

      const ctx = makeTestCtx('watchdog-push-fails', { botDir: work, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))
      await watchdogSyncRepo(syncContext(ctx), log)

      const marker = join(ctx.stateDir, 'PUSH_FAILED')
      expect(await Bun.file(marker).exists()).toBe(true)
      expect(await readFile(marker, 'utf8')).toContain('failed')
      const logText = await readFile(join(ctx.stateDir, 'test.log'), 'utf8')
      expect(logText).toContain('is NOT reaching GitHub')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('watchdogSyncRepo: same-line conflict aborts rebase and flags RECONCILE_NEEDED, tree left clean', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const workA = join(root, 'workA')
      const workB = join(root, 'workB')
      await initBare(origin)
      await initClone(origin, workA)
      await writeFile(join(workA, 'shared.txt'), 'line one\n')
      await commitAll(workA, 'base commit')
      await git(workA, ['push', '--quiet', 'origin', 'main'])

      await initClone(origin, workB)
      await writeFile(join(workB, 'shared.txt'), 'line one, edited by B\n')
      await commitAll(workB, 'edit from B')
      await git(workB, ['push', '--quiet', 'origin', 'main'])

      // workA edits the same line locally without fetching B's push (uncommitted).
      await writeFile(join(workA, 'shared.txt'), 'line one, edited by A\n')

      const ctx = makeTestCtx('watchdog-sync-conflict', { botDir: workA, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))
      await watchdogSyncRepo(syncContext(ctx), log)

      expect(await Bun.file(join(ctx.stateDir, 'RECONCILE_NEEDED')).exists()).toBe(true)

      const rebaseDirCheck = await git(workA, ['rev-parse', '--git-path', 'rebase-merge'])
      expect(await Bun.file(rebaseDirCheck.stdout).exists()).toBe(false)

      // The local commit still exists (rebase aborted leaves it un-rebased on
      // top of the OLD base), and it's still ahead of what got pushed.
      const log1 = await git(workA, ['log', '-1', '--pretty=%s'])
      expect(log1.stdout).toContain('watchdog-sync-conflict: sync')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('watchdogSyncRepo: non-git bot logs and returns without touching anything', async () => {
    const root = await tempDir()
    try {
      const plain = join(root, 'plain-folder')
      await mkdir(plain, { recursive: true })
      await writeFile(join(plain, 'note.txt'), 'not a git repo\n')

      const ctx = makeTestCtx('non-git-bot', { botDir: plain, gitSync: 'auto' })
      const log = makeLogger(join(ctx.stateDir, 'test.log'))
      await watchdogSyncRepo(syncContext(ctx), log)

      const logText = await readFile(join(ctx.stateDir, 'test.log'), 'utf8')
      expect(logText).toContain('non-git agent — skipping git sync')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('autosync commits only its own folder; a sibling agent\'s staged change stays staged', async () => {
    const root = await tempDir()
    try {
      const repo = join(root, 'brain')
      await initNoUpstream(join(root, 'origin.git'), repo)
      await mkdir(join(repo, 'helperbot'), { recursive: true })
      await mkdir(join(repo, 'otherbot'), { recursive: true })
      await writeFile(join(repo, 'helperbot', 'a.txt'), '1')
      await writeFile(join(repo, 'otherbot', 'b.txt'), '1')
      await commitAll(repo, 'initial')
      // A change staged in each folder, plus an untracked file in the sibling's.
      await writeFile(join(repo, 'helperbot', 'a.txt'), '2')
      await writeFile(join(repo, 'otherbot', 'b.txt'), '2')
      await writeFile(join(repo, 'otherbot', 'new.txt'), 'x')
      await git(repo, ['add', '-A'])

      const stateDir = join(root, 'state')
      await mkdir(stateDir)
      const ctx = makeTestCtx('helperbot', { botDir: join(repo, 'helperbot'), gitSync: 'auto', stateDir })
      await autosync(syncContext(ctx), async () => {}, () => 1_700_000_000_000)

      const committed = (await git(repo, ['show', '--name-only', '--format=', 'HEAD'])).stdout.split('\n').filter(Boolean)
      expect(committed).toEqual(['helperbot/a.txt'])
      const staged = (await git(repo, ['diff', '--cached', '--name-only'])).stdout.split('\n').filter(Boolean).sort()
      expect(staged).toEqual(['otherbot/b.txt', 'otherbot/new.txt'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a shared/ folder with no tracked files does not stop the commit', async () => {
    const root = await tempDir()
    try {
      const repo = join(root, 'brain')
      await initNoUpstream(join(root, 'origin.git'), repo)
      await mkdir(join(repo, 'helperbot'), { recursive: true })
      await mkdir(join(repo, 'shared'), { recursive: true })
      await writeFile(join(repo, '.gitignore'), 'shared/*.tmp\n')
      await writeFile(join(repo, 'shared', 'x.tmp'), 'ignored')
      await writeFile(join(repo, 'helperbot', 'a.txt'), '1')
      await commitAll(repo, 'initial')
      await writeFile(join(repo, 'helperbot', 'a.txt'), '2')
      const stateDir = join(root, 'state')
      await mkdir(stateDir)
      const ctx = makeTestCtx('helperbot', { botDir: join(repo, 'helperbot'), gitSync: 'auto', stateDir })
      await autosync(syncContext(ctx), async () => {}, () => 1_700_000_000_000)
      expect((await git(repo, ['show', '--name-only', '--format=%s', 'HEAD'])).stdout).toContain('helperbot/a.txt')
      expect((await git(repo, ['status', '--porcelain'])).stdout).toBe('')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('provisionHooks — plan-usage context (PLAN_LIMIT_CONTEXT)', () => {
  async function hooksFor(mode: string | undefined): Promise<any> {
    const root = await tempDir()
    const ctx = makeTestCtx('limits-hook', {
      botDir: root,
      harnessDir: root,
      raw: mode === undefined ? {} : { PLAN_LIMIT_CONTEXT: mode },
    })
    await provisionHooks(ctx)
    const settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
    return { settings, root }
  }

  const cmds = (blocks: any[] | undefined): string[] =>
    (blocks ?? []).flatMap((b: any) => (b.hooks ?? []).map((h: any) => h.command as string))

  // Default is session: inject it at session
  // start. The cheap half is the default; the per-turn half is not.
  test('default is SESSION — the baseline is on, the per-turn hook is not', async () => {
    const { settings, root } = await hooksFor(undefined)
    try {
      expect(cmds(settings.hooks.SessionStart).some(c => c.includes('limits-context') && c.includes('--always'))).toBe(true)
      expect(settings.hooks.UserPromptSubmit).toBeUndefined()
      // every kind of start tells the agent to read its recent messages first
      expect(cmds(settings.hooks.SessionStart).filter(c => c.includes('read your recent messages'))).toHaveLength(1)
      // the pre-existing back-online hook is untouched
      expect(cmds(settings.hooks.SessionStart).some(c => c.includes('notify-restart'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  // A /clear wipes the context exactly as thoroughly as a relaunch does, and
  // it can happen far more often (idle-clear). A baseline that
  // only fires on `startup` is therefore absent from most of a bot's sessions.
  test('the baseline fires on every kind of session start, not just startup', async () => {
    const { settings, root } = await hooksFor('session')
    try {
      const block = (settings.hooks.SessionStart as any[]).find(b =>
        (b.hooks ?? []).some((h: any) => (h.command as string).includes('limits-context')),
      )
      for (const kind of ['startup', 'resume', 'clear', 'compact']) {
        expect(block.matcher.split('|')).toContain(kind)
      }
      // notify-restart DMs the operator, so it must stay startup-only — a /clear is not
      // news worth a push notification.
      const restart = (settings.hooks.SessionStart as any[]).find(b =>
        (b.hooks ?? []).some((h: any) => (h.command as string).includes('notify-restart')),
      )
      expect(restart.matcher).toBe('startup')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("'session' adds the startup baseline only, never a per-turn hook", async () => {
    const { settings, root } = await hooksFor('session')
    try {
      const start = cmds(settings.hooks.SessionStart)
      expect(start.some(c => c.includes('limits-context') && c.includes('--always'))).toBe(true)
      expect(settings.hooks.UserPromptSubmit).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("'on' adds both, and the per-turn one is NOT --always", async () => {
    const { settings, root } = await hooksFor('on')
    try {
      expect(cmds(settings.hooks.SessionStart).some(c => c.includes('limits-context'))).toBe(true)
      const turn = cmds(settings.hooks.UserPromptSubmit)
      expect(turn).toHaveLength(1)
      expect(turn[0]).toContain('limits-context')
      expect(turn[0]).not.toContain('--always')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('the flag is case- and whitespace-insensitive', async () => {
    const { settings, root } = await hooksFor('  On  ')
    try {
      expect(settings.hooks.UserPromptSubmit).toBeDefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('re-provisioning is idempotent — hooks do not accumulate across launches', async () => {
    const root = await tempDir()
    try {
      const ctx = makeTestCtx('limits-idem', { botDir: root, harnessDir: root, raw: { PLAN_LIMIT_CONTEXT: 'on' } })
      await provisionHooks(ctx)
      await provisionHooks(ctx)
      await provisionHooks(ctx)
      const settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
      expect(cmds(settings.hooks.SessionStart).filter(c => c.includes('limits-context'))).toHaveLength(1)
      expect(cmds(settings.hooks.SessionStart).filter(c => c.includes('notify-restart'))).toHaveLength(1)
      expect(cmds(settings.hooks.UserPromptSubmit)).toHaveLength(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  // The switch must go both ways. A provisioner that only adds turns the flag
  // into a latch you can only undo by hand-editing settings.local.json.
  test('turning it back OFF removes both hooks on the next launch', async () => {
    const root = await tempDir()
    try {
      await provisionHooks(makeTestCtx('limits-off', { botDir: root, harnessDir: root, raw: { PLAN_LIMIT_CONTEXT: 'on' } }))
      let settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
      expect(settings.hooks.UserPromptSubmit).toBeDefined()

      await provisionHooks(makeTestCtx('limits-off', { botDir: root, harnessDir: root, raw: { PLAN_LIMIT_CONTEXT: 'off' } }))
      settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
      expect(settings.hooks.UserPromptSubmit).toBeUndefined()
      expect(cmds(settings.hooks.SessionStart).some(c => c.includes('limits-context'))).toBe(false)
      expect(cmds(settings.hooks.SessionStart).some(c => c.includes('notify-restart'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test("a bot's own UserPromptSubmit hooks survive both enabling and disabling", async () => {
    const root = await tempDir()
    try {
      await mkdir(join(root, '.claude'), { recursive: true })
      await writeFile(
        join(root, '.claude', 'settings.local.json'),
        JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'mine.sh' }] }] } }),
      )
      await provisionHooks(makeTestCtx('limits-keep', { botDir: root, harnessDir: root, raw: { PLAN_LIMIT_CONTEXT: 'on' } }))
      let settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
      expect(cmds(settings.hooks.UserPromptSubmit)).toContain('mine.sh')

      // unset = the 'session' default: baseline only, so ours must be dropped
      await provisionHooks(makeTestCtx('limits-keep', { botDir: root, harnessDir: root, raw: {} }))
      settings = JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))
      expect(cmds(settings.hooks.UserPromptSubmit)).toEqual(['mine.sh'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('provisionHooks (real temp dir JSON merge)', () => {
  test('creates settings.local.json with a SessionStart(startup) hook when none exists', async () => {
    const root = await tempDir()
    try {
      const ctx = makeTestCtx('hooks-fresh', { botDir: root, harnessDir: root })
      await provisionHooks(ctx)

      const settingsPath = join(root, '.claude', 'settings.local.json')
      const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
      // Two blocks now: the back-online ping and the plan-usage baseline that
      // 'session' (the default) provisions. Assert on the ping specifically
      // rather than on the count, which is not the property under test.
      const ping = settings.hooks.SessionStart.filter((b: any) =>
        b.hooks.some((h: any) => (h.command as string).includes('notify-restart')),
      )
      expect(ping).toHaveLength(1)
      expect(ping[0].matcher).toBe('startup')
      expect(ping[0].hooks[0].command).toContain('notify-restart')

      const giti = await readFile(join(root, '.claude', '.gitignore'), 'utf8')
      expect(giti.split('\n')).toContain('/settings.local.json')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('replaces a prior harness-managed block but preserves the bots own keys/hooks', async () => {
    const root = await tempDir()
    try {
      await mkdir(join(root, '.claude'), { recursive: true })
      const settingsPath = join(root, '.claude', 'settings.local.json')
      const existing = {
        somePref: true,
        hooks: {
          SessionStart: [
            { matcher: 'startup', hooks: [{ type: 'command', command: '"/old/harness/bin/notify-restart.sh"' }] },
          ],
          Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'echo bye' }] }],
        },
      }
      await writeFile(settingsPath, JSON.stringify(existing, null, 2))

      const ctx = makeTestCtx('hooks-merge', { botDir: root, harnessDir: root })
      await provisionHooks(ctx)

      const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
      expect(settings.somePref).toBe(true)
      expect(settings.hooks.Stop).toEqual(existing.hooks.Stop)
      const ping = settings.hooks.SessionStart.filter((b: any) =>
        b.hooks.some((h: any) => (h.command as string).includes('notify-restart')),
      )
      // Exactly one: the stale block pointing at /old/harness was replaced, not
      // appended to.
      expect(ping).toHaveLength(1)
      // The hook calls the bot's SELECTED harness by absolute path (harnessDir =
      // root here), never a bare `seeyourai` that PATH could misresolve.
      expect(ping[0].hooks[0].command).toBe(`"${join(root, 'bin', 'seeyourai')}" internal notify-restart`)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('is idempotent across repeated calls (single SessionStart block, not accumulating)', async () => {
    const root = await tempDir()
    try {
      const ctx = makeTestCtx('hooks-idempotent', { botDir: root, harnessDir: root })
      await provisionHooks(ctx)
      await provisionHooks(ctx)
      await provisionHooks(ctx)

      const settingsPath = join(root, '.claude', 'settings.local.json')
      const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
      // One block per harness-managed hook, however many launches happen.
      expect(settings.hooks.SessionStart).toHaveLength(4)
      const commands = settings.hooks.SessionStart.flatMap((b: any) => b.hooks.map((h: any) => h.command as string))
      expect(commands.filter((c: string) => c.includes('notify-restart'))).toHaveLength(1)
      expect(commands.filter((c: string) => c.includes('limits-context'))).toHaveLength(1)
      expect(commands.filter((c: string) => c.includes('schedules-context'))).toHaveLength(1)

      const giti = await readFile(join(root, '.claude', '.gitignore'), 'utf8')
      expect(giti.split('\n').filter((l: string) => l === '/settings.local.json')).toHaveLength(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('provisionTelegramEnv (telegram plugin token file)', () => {
  test('writes $TELEGRAM_STATE_DIR/.env with token + chat id for a telegram bot', async () => {
    const root = await tempDir()
    try {
      const stateDir = join(root, 'channels', 'tgbot', 'telegram')
      const ctx = makeTestCtx('tgbot', {
        botCmd: 'claude --channels plugin:telegram@claude-plugins-official',
        telegramStateDir: stateDir,
        telegramBotToken: '123456:AAHdummyTokenForTest',
        telegramChatId: '1234567890',
      })
      await provisionTelegramEnv(ctx)

      const env = await readFile(join(stateDir, '.env'), 'utf8')
      expect(env).toContain('TELEGRAM_BOT_TOKEN=123456:AAHdummyTokenForTest')
      expect(env).toContain('TELEGRAM_CHAT_ID=1234567890')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('is a no-op for a non-telegram bot (no token, no .env written)', async () => {
    const root = await tempDir()
    try {
      const stateDir = join(root, 'channels', 'plainbot', 'telegram')
      const ctx = makeTestCtx('plainbot', {
        botCmd: 'claude --model claude-haiku-4-5',
        telegramStateDir: stateDir,
      })
      await provisionTelegramEnv(ctx)
      expect(await Bun.file(join(stateDir, '.env')).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('overwrites a stale token on each launch (rotation-safe)', async () => {
    const root = await tempDir()
    try {
      const stateDir = join(root, 'channels', 'rotbot', 'telegram')
      const base = {
        botCmd: 'claude --channels plugin:telegram@claude-plugins-official',
        telegramStateDir: stateDir,
        telegramChatId: '1',
      }
      await provisionTelegramEnv(makeTestCtx('rotbot', { ...base, telegramBotToken: 'old:TOKEN' }))
      await provisionTelegramEnv(makeTestCtx('rotbot', { ...base, telegramBotToken: 'new:TOKEN' }))
      const env = await readFile(join(stateDir, '.env'), 'utf8')
      expect(env).toContain('TELEGRAM_BOT_TOKEN=new:TOKEN')
      expect(env).not.toContain('old:TOKEN')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

test('the managed Telegram reply rule follows switches and preserves user instructions', async () => {
  const botDir = await tempDir()
  const ctx = makeTestCtx('helperbot', { botDir, seeyouraiHome: botDir })
  const agents = join(botDir, 'AGENTS.md')
  const claude = join(botDir, 'CLAUDE.md')
  const rulePath = '.claude/rules/seeyourai-telegram.md'
  const rule = join(botDir, rulePath)
  const gitignore = join(botDir, '.claude', '.gitignore')
  expect((await git(botDir, ['init', '-q'])).code).toBe(0)
  await mkdir(join(botDir, '.claude'))
  await writeFile(gitignore, '/settings.local.json')
  await writeFile(agents, '# Helperbot\n')
  await writeFile(claude, '# Helperbot instructions\n')
  const plugin = 'claude --channels plugin:telegram@claude-plugins-official'
  const server = 'claude --dangerously-load-development-channels server:telegram'
  const setup = (botCmd: string) => provisionTelegramInstructions({ ...ctx, botCmd })

  await setup(plugin)
  expect(await readFile(rule, 'utf8')).toContain('mcp__plugin_telegram_telegram__reply')
  expect((await git(botDir, ['check-ignore', '--', rulePath])).stdout).toBe(rulePath)
  await writeFile(rule, '<!-- Managed by seeyourai -->\n\nOld reply instructions.\n')
  await setup(server)
  expect(await readFile(rule, 'utf8')).toContain('mcp__telegram__reply')
  await setup(plugin)
  expect(await readFile(rule, 'utf8')).toContain('mcp__plugin_telegram_telegram__reply')
  expect(await readFile(gitignore, 'utf8')).toBe('/settings.local.json\n/rules/seeyourai-telegram.md\n')
  await writeFile(rule, '<!-- Managed by seeyourai -->\n\nOld reply instructions.\n')
  await setup('claude')
  expect(await Bun.file(rule).exists()).toBe(false)

  await writeFile(rule, 'Use the reply tool named in the channel message.\n')
  await setup(server)
  await setup('claude')
  expect(await readFile(rule, 'utf8')).toBe('Use the reply tool named in the channel message.\n')
  expect(await readFile(agents, 'utf8')).toBe('# Helperbot\n')
  expect(await readFile(claude, 'utf8')).toBe('# Helperbot instructions\n')
})

describe('provisionTelegramServer (.mcp.json follows BOT_CMD for server:telegram)', () => {
  const ours = 'claude --dangerously-load-development-channels server:mail server:telegram'
  const plugin = 'claude --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail'
  const mcpOf = async (dir: string) => JSON.parse(await readFile(join(dir, '.mcp.json'), 'utf8')).mcpServers

  test('adds it next to the other servers, re-points a stale checkout, and takes it out on rollback', async () => {
    const root = await tempDir()
    try {
      await writeFile(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { mail: { command: 'bun', args: ['/h/channels/mail/server.ts'] } } }))
      const lines: string[] = []
      const log = async (l: string) => void lines.push(l)
      await provisionTelegramServer(makeTestCtx('tg', { botDir: root, harnessDir: '/h', botCmd: ours }), log)
      expect(await mcpOf(root)).toEqual({ mail: { command: 'bun', args: ['/h/channels/mail/server.ts'] }, telegram: { command: 'bun', args: ['--no-env-file', '--config=/dev/null', '/h/channels/telegram/server.ts'] } })

      await provisionTelegramServer(makeTestCtx('tg', { botDir: root, harnessDir: '/new', botCmd: ours }), log)
      expect((await mcpOf(root)).telegram).toEqual({ command: 'bun', args: ['--no-env-file', '--config=/dev/null', '/new/channels/telegram/server.ts'] })

      await provisionTelegramServer(makeTestCtx('tg', { botDir: root, harnessDir: '/new', botCmd: plugin }), log)
      expect(Object.keys(await mcpOf(root))).toEqual(['mail'])
      expect(lines.at(-1)).toContain('BOT_CMD no longer loads it')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('never touches a hand-written telegram server, an unreadable .mcp.json, or a bot on a local model', async () => {
    const root = await tempDir()
    try {
      const hand = JSON.stringify({ mcpServers: { telegram: { command: 'node', args: ['my-telegram.js'] } } })
      await writeFile(join(root, '.mcp.json'), hand)
      await provisionTelegramServer(makeTestCtx('tg', { botDir: root, harnessDir: '/h', botCmd: ours }))
      await provisionTelegramServer(makeTestCtx('tg', { botDir: root, harnessDir: '/h', botCmd: plugin }))
      expect(await readFile(join(root, '.mcp.json'), 'utf8')).toBe(hand)

      await writeFile(join(root, '.mcp.json'), '{ not json')
      await provisionTelegramServer(makeTestCtx('tg', { botDir: root, harnessDir: '/h', botCmd: ours }))
      expect(await readFile(join(root, '.mcp.json'), 'utf8')).toBe('{ not json')

      await rm(join(root, '.mcp.json'))
      const provider = { name: 'ollama' } as BotProvider
      await provisionTelegramServer(makeTestCtx('tg', { botDir: root, harnessDir: '/h', botCmd: ours, provider }))
      expect(await Bun.file(join(root, '.mcp.json')).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('provisionTelegramPluginOff (server:telegram turns the upstream plugin off for that bot)', () => {
  const ours = 'claude --dangerously-load-development-channels server:mail server:telegram'
  const plugin = 'claude --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail'
  const PLUGIN = 'telegram@claude-plugins-official'
  const ctxAt = (root: string, botCmd: string, extra: Record<string, unknown> = {}) =>
    makeTestCtx('tg', { botDir: join(root, 'bot'), stateDir: join(root, 'bot', '.watchdog'), botCmd, ...extra })
  const settingsFile = (root: string) => join(root, 'bot', '.claude', 'settings.local.json')
  const read = async (root: string) => JSON.parse(await readFile(settingsFile(root), 'utf8'))

  test('creates the file and folder, logs one line, and rollback takes out only what it wrote', async () => {
    const root = await tempDir()
    try {
      const lines: string[] = []
      const log = async (l: string) => void lines.push(l)
      await provisionTelegramPluginOff(ctxAt(root, ours), log)
      expect(await read(root)).toEqual({ enabledPlugins: { [PLUGIN]: false } })
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('turned the Telegram plugin off')

      await provisionTelegramPluginOff(ctxAt(root, ours), log) // idempotent and quiet
      expect(lines).toHaveLength(1)

      await provisionTelegramPluginOff(ctxAt(root, plugin), log)
      expect(await read(root)).toEqual({})
      expect(lines).toHaveLength(2)
      expect(lines[1]).toContain('no longer loads it')
      await provisionTelegramPluginOff(ctxAt(root, plugin), log) // nothing left to undo
      expect(lines).toHaveLength(2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('merges into existing settings: every other key stays, before and after rollback', async () => {
    const root = await tempDir()
    try {
      await mkdir(join(root, 'bot', '.claude'), { recursive: true })
      const other = { hooks: { SessionStart: [] }, enabledPlugins: { 'other@market': true }, permissions: { allow: ['Bash(ls)'] } }
      await writeFile(settingsFile(root), JSON.stringify(other))
      await provisionTelegramPluginOff(ctxAt(root, ours))
      expect(await read(root)).toEqual({ ...other, enabledPlugins: { 'other@market': true, [PLUGIN]: false } })
      await provisionTelegramPluginOff(ctxAt(root, plugin))
      expect(await read(root)).toEqual(other)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a false the user set is left alone on rollback; a true is switched off and then removed', async () => {
    const root = await tempDir()
    try {
      await mkdir(join(root, 'bot', '.claude'), { recursive: true })
      const own = JSON.stringify({ enabledPlugins: { [PLUGIN]: false } })
      await writeFile(settingsFile(root), own)
      await provisionTelegramPluginOff(ctxAt(root, ours))
      await provisionTelegramPluginOff(ctxAt(root, plugin))
      expect(await readFile(settingsFile(root), 'utf8')).toBe(own)

      await writeFile(settingsFile(root), JSON.stringify({ enabledPlugins: { [PLUGIN]: true } }))
      await provisionTelegramPluginOff(ctxAt(root, ours))
      expect((await read(root)).enabledPlugins[PLUGIN]).toBe(false)
      // the user turns it back on while on server:telegram: rollback does not undo that
      await writeFile(settingsFile(root), JSON.stringify({ enabledPlugins: { [PLUGIN]: true } }))
      await provisionTelegramPluginOff(ctxAt(root, plugin))
      expect((await read(root)).enabledPlugins[PLUGIN]).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('invalid JSON, a bot on a local model, and a bot on the plugin are all left as they are', async () => {
    const root = await tempDir()
    try {
      await mkdir(join(root, 'bot', '.claude'), { recursive: true })
      await writeFile(settingsFile(root), '{ not json')
      const lines: string[] = []
      await provisionTelegramPluginOff(ctxAt(root, ours), async l => void lines.push(l))
      expect(await readFile(settingsFile(root), 'utf8')).toBe('{ not json')
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('not valid JSON')

      await rm(settingsFile(root))
      await provisionTelegramPluginOff(ctxAt(root, ours, { provider: { name: 'ollama' } as BotProvider }))
      await provisionTelegramPluginOff(ctxAt(root, plugin))
      expect(await Bun.file(settingsFile(root)).exists()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('provisionSkills (real temp dirs, symlink-skip behavior)', () => {
  test('symlinks harness skills into the bot, skips a real (non-symlink) dest of the same name', async () => {
    const root = await tempDir()
    try {
      const harnessDir = join(root, 'harness')
      const botDir = join(root, 'bot')
      const harnessSkills = join(harnessDir, '.claude', 'skills')
      await mkdir(join(harnessSkills, 'restart'), { recursive: true })
      await writeFile(join(harnessSkills, 'restart', 'SKILL.md'), '# restart\n')
      await mkdir(join(harnessSkills, 'shared-name'), { recursive: true })
      await writeFile(join(harnessSkills, 'shared-name', 'SKILL.md'), '# harness version\n')

      // Bot already has its OWN real (non-symlink) skill with the same name —
      // it must win and be left untouched.
      const botSkills = join(botDir, '.claude', 'skills')
      await mkdir(join(botSkills, 'shared-name'), { recursive: true })
      await writeFile(join(botSkills, 'shared-name', 'SKILL.md'), '# bots own version\n')

      const ctx = makeTestCtx('skills-1', { botDir, harnessDir })
      await provisionSkills(ctx)

      const restartLink = await lstat(join(botSkills, 'restart'))
      expect(restartLink.isSymbolicLink()).toBe(true)

      const sharedEntry = await lstat(join(botSkills, 'shared-name'))
      expect(sharedEntry.isSymbolicLink()).toBe(false)
      const sharedContent = await readFile(join(botSkills, 'shared-name', 'SKILL.md'), 'utf8')
      expect(sharedContent).toBe('# bots own version\n')

      const giti = await readFile(join(botSkills, '.gitignore'), 'utf8')
      const lines = giti.split('\n')
      expect(lines).toContain('/restart')
      expect(lines).not.toContain('/shared-name')
      expect(lines).toContain('/.gitignore')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('re-provisioning overwrites a stale symlink rather than erroring (EEXIST handled)', async () => {
    const root = await tempDir()
    try {
      const harnessDir = join(root, 'harness')
      const botDir = join(root, 'bot')
      const harnessSkills = join(harnessDir, '.claude', 'skills')
      await mkdir(join(harnessSkills, 'foo'), { recursive: true })
      await writeFile(join(harnessSkills, 'foo', 'SKILL.md'), '# v1\n')

      const ctx = makeTestCtx('skills-2', { botDir, harnessDir })
      await provisionSkills(ctx)
      await provisionSkills(ctx)

      const dest = join(botDir, '.claude', 'skills', 'foo')
      const st = await lstat(dest)
      expect(st.isSymbolicLink()).toBe(true)
      const content = await readFile(join(dest, 'SKILL.md'), 'utf8')
      expect(content).toBe('# v1\n')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('.agents/skills layout: a harness in it, a new bot gets it, .claude/skills a relative link', async () => {
    const root = await tempDir()
    try {
      const harnessDir = join(root, 'harness')
      const botDir = join(root, 'bot')
      await mkdir(join(harnessDir, '.agents', 'skills', 'restart'), { recursive: true })
      await writeFile(join(harnessDir, '.agents', 'skills', 'restart', 'SKILL.md'), '# restart\n')
      await mkdir(join(harnessDir, '.claude'), { recursive: true })
      await symlink('../.agents/skills', join(harnessDir, '.claude', 'skills'))
      await mkdir(botDir, { recursive: true })

      await provisionSkills(makeTestCtx('skills-agents', { botDir, harnessDir }))

      const link = join(botDir, '.claude', 'skills')
      expect((await lstat(link)).isSymbolicLink()).toBe(true)
      expect(await readlink(link)).toBe(join('..', '.agents', 'skills'))
      const dest = join(botDir, '.agents', 'skills', 'restart')
      expect((await lstat(dest)).isSymbolicLink()).toBe(true)
      // The canonical harness path, not one through the harness's own link.
      expect(await readlink(dest)).toBe(join(harnessDir, '.agents', 'skills', 'restart'))
      expect(await readdir(link)).toContain('restart')
      expect(await readFile(join(link, 'restart', 'SKILL.md'), 'utf8')).toBe('# restart\n')
      expect((await readFile(join(botDir, '.agents', 'skills', '.gitignore'), 'utf8')).split('\n')).toContain('/restart')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('an older bot with a real .claude/skills folder keeps it; no .agents is made', async () => {
    const root = await tempDir()
    try {
      const harnessDir = join(root, 'harness')
      const botDir = join(root, 'bot')
      await mkdir(join(harnessDir, '.agents', 'skills', 'restart'), { recursive: true })
      await mkdir(join(botDir, '.claude', 'skills', 'mine'), { recursive: true })

      await provisionSkills(makeTestCtx('skills-old', { botDir, harnessDir }))

      const skills = join(botDir, '.claude', 'skills')
      expect((await lstat(skills)).isSymbolicLink()).toBe(false)
      expect((await readdir(skills)).sort()).toEqual(['.gitignore', 'mine', 'restart'])
      expect(await readdir(botDir)).toEqual(['.claude'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a .claude/skills link to a missing .agents/skills: the link is kept and its target made', async () => {
    const root = await tempDir()
    try {
      const harnessDir = join(root, 'harness')
      const botDir = join(root, 'bot')
      await mkdir(join(harnessDir, '.agents', 'skills', 'restart'), { recursive: true })
      await mkdir(join(botDir, '.claude'), { recursive: true })
      await symlink('../.agents/skills', join(botDir, '.claude', 'skills'))

      await provisionSkills(makeTestCtx('skills-dangling', { botDir, harnessDir }))

      expect(await readlink(join(botDir, '.claude', 'skills'))).toBe('../.agents/skills')
      expect(await readdir(join(botDir, '.agents', 'skills'))).toContain('restart')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a renamed harness skill: its old link is removed; the bot\'s own skills and other links stay', async () => {
    const root = await tempDir()
    try {
      const harnessDir = join(root, 'harness')
      const botDir = join(root, 'bot')
      const elsewhere = join(root, 'elsewhere')
      await mkdir(join(harnessDir, '.agents', 'skills', 'restart'), { recursive: true })
      await mkdir(join(harnessDir, '.agents', 'skills', 'configure'), { recursive: true })
      await mkdir(botDir, { recursive: true })
      await provisionSkills(makeTestCtx('skills-rename', { botDir, harnessDir }))

      // The harness renames restart → seeyourai and drops configure.
      await rename(join(harnessDir, '.agents', 'skills', 'restart'), join(harnessDir, '.agents', 'skills', 'seeyourai'))
      await rm(join(harnessDir, '.agents', 'skills', 'configure'), { recursive: true })
      const skills = join(botDir, '.agents', 'skills')
      await mkdir(join(skills, 'mine'), { recursive: true })                          // the bot's own skill
      await symlink(join(elsewhere, 'gone'), join(skills, 'not-ours'))               // a link we did not make

      await provisionSkills(makeTestCtx('skills-rename', { botDir, harnessDir }))

      expect((await readdir(skills)).sort()).toEqual(['.gitignore', 'mine', 'not-ours', 'seeyourai'])
      const giti = (await readFile(join(skills, '.gitignore'), 'utf8')).split('\n')
      expect(giti).toContain('/seeyourai')
      expect(giti).not.toContain('/restart')
      expect(giti).not.toContain('/configure')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('no harness skills dir -> no-op, no error', async () => {
    const root = await tempDir()
    try {
      const botDir = join(root, 'bot')
      await mkdir(botDir, { recursive: true })
      const ctx = makeTestCtx('skills-none', { botDir, harnessDir: join(root, 'no-such-harness') })
      await expect(provisionSkills(ctx)).resolves.toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('provisionAgentFolder', () => {
  test('a restricted bot gets no hooks and no skills, and the log says so; others do', async () => {
    const root = await mkdtemp(join(tmpdir(), 'syai-restricted-'))
    try {
      const harnessDir = join(root, 'harness')
      await mkdir(join(harnessDir, '.claude', 'skills', 'restart'), { recursive: true })
      const lines: string[] = []
      const log = async (m: string) => void lines.push(m)
      const locked = join(root, 'locked')
      await mkdir(locked)
      await provisionAgentFolder(makeTestCtx('locked', { botDir: locked, harnessDir, restricted: true }), log)
      expect(await Bun.file(join(locked, '.claude', 'settings.local.json')).exists()).toBe(false)
      expect(await readdir(locked)).toEqual([])
      expect(lines.join('\n')).toContain('no back-online ping')
      const open = join(root, 'open')
      await mkdir(open)
      await provisionAgentFolder(makeTestCtx('open', { botDir: open, harnessDir }), log)
      expect(await Bun.file(join(open, '.claude', 'settings.local.json')).exists()).toBe(true)
      expect(await readdir(join(open, '.claude', 'skills'))).toContain('restart')
      expect(lines).toHaveLength(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('provisionMcpApproval (our own servers are pre-approved, nothing else)', () => {
  const ours = { mail: { command: 'bun', args: ['/h/channels/mail/server.ts'] }, web: { command: 'helper', args: ['internal', 'channel', 'web'] } }
  const setup = async (mcp: unknown, settings?: unknown) => {
    const root = await tempDir()
    await writeFile(join(root, '.mcp.json'), JSON.stringify({ mcpServers: mcp }))
    if (settings !== undefined) {
      await mkdir(join(root, '.claude'), { recursive: true })
      await writeFile(join(root, '.claude', 'settings.local.json'), typeof settings === 'string' ? settings : JSON.stringify(settings))
    }
    return root
  }
  const run = async (root: string) => provisionMcpApproval(makeTestCtx('mcp', { botDir: root, harnessDir: root }))
  const read = async (root: string) => JSON.parse(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8'))

  test('names only our servers, keeps other keys, and is idempotent', async () => {
    const root = await setup({ ...ours, mine: { command: 'cat' } }, { model: 'opus', enabledMcpjsonServers: ['mine'] })
    try {
      await run(root)
      expect(await read(root)).toEqual({ model: 'opus', enabledMcpjsonServers: ['mine', 'mail', 'web'] })
      const before = await readFile(join(root, '.claude', 'settings.local.json'), 'utf8')
      await run(root)
      expect(await readFile(join(root, '.claude', 'settings.local.json'), 'utf8')).toBe(before)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('creates the file, never uses enableAllProjectMcpServers, and skips a hand-written look-alike', async () => {
    const root = await setup({ mail: ours.mail, web: { command: 'cat' } })
    try {
      await run(root)
      expect(await read(root)).toEqual({ enabledMcpjsonServers: ['mail'] })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a server the user disabled stays off; unreadable settings are left alone', async () => {
    const root = await setup(ours, { disabledMcpjsonServers: ['web'] })
    const bad = await setup(ours, '{ nope')
    try {
      await run(root)
      expect(await read(root)).toEqual({ disabledMcpjsonServers: ['web'], enabledMcpjsonServers: ['mail'] })
      await run(bad)
      expect(await readFile(join(bad, '.claude', 'settings.local.json'), 'utf8')).toBe('{ nope')
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(bad, { recursive: true, force: true })
    }
  })
})

describe('brain guard: working files stay out of the commit', () => {
  async function setup() {
    const root = await tempDir()
    const origin = join(root, 'origin.git')
    const brain = join(root, 'brain')
    await initBare(origin)
    await initNoUpstream(origin, brain)
    await writeFile(join(brain, 'README.md'), 'x\n')
    await writeFile(join(brain, '.gitignore'), '.watchdog/\n') // as a real agent folder has
    await commitAll(brain, 'init')
    const ctx = makeTestCtx('helperbot', { botDir: brain, stateDir: join(brain, '.watchdog'), gitSync: 'on', seeyouraiHome: root })
    await mkdir(ctx.stateDir, { recursive: true })
    const log = makeLogger(join(root, 'log.txt'))
    return { brain, ctx, log, logFile: join(root, 'log.txt') }
  }
  const tracked = async (brain: string) => (await git(brain, ['ls-files'])).stdout.split('\n')

  test('image and big file are held once and left on disk; markdown commits', async () => {
    const { brain, ctx, log, logFile } = await setup()
    await writeFile(join(brain, 'shot.png'), 'png')
    await writeFile(join(brain, 'big.txt'), Buffer.alloc(6 * 1024 * 1024))
    await mkdir(join(brain, 'canvas'))
    await writeFile(join(brain, 'canvas', 'a.md'), 'scratch')
    await mkdir(join(brain, 'data'))
    await writeFile(join(brain, 'data', 'notes.md'), 'real notes')
    await writeFile(join(brain, 'notes.md'), 'hello\n')
    await autosync(syncContext(ctx), log)
    const files = await tracked(brain)
    expect(files).toContain('notes.md')
    expect(files).toContain('data/notes.md')
    for (const f of ['shot.png', 'big.txt', 'canvas/a.md']) { expect(files).not.toContain(f); expect((await lstat(join(brain, f))).isFile()).toBe(true) }
    await writeFile(join(brain, 'more.md'), 'again\n')
    await autosync(syncContext(ctx), log)
    expect((await readFile(logFile, 'utf8')).match(/held back from the brain: shot\.png/g)?.length).toBe(1)
    expect(await readFile(join(ctx.stateDir, 'BRAIN_HELD'), 'utf8')).toContain('big.txt')
  })

  test('an allowed image commits; already-tracked images keep syncing edits', async () => {
    const { brain, ctx, log } = await setup()
    await writeFile(join(brain, 'old.png'), 'v1')
    await commitAll(brain, 'old image')
    await writeFile(join(brain, '.brain-allow'), 'docs/*.png\n')
    await mkdir(join(brain, 'docs'))
    await writeFile(join(brain, 'docs', 'diagram.png'), 'd')
    await writeFile(join(brain, 'other.png'), 'o')
    await writeFile(join(brain, 'old.png'), 'v2')
    await autosync(syncContext(ctx), log)
    const files = await tracked(brain)
    expect(files).toContain('docs/diagram.png')
    expect(files).not.toContain('other.png')
    expect((await git(brain, ['status', '--porcelain', '--', 'old.png'])).stdout).toBe('')
  })

  test('only held files pending: nothing is committed', async () => {
    const { brain, ctx, log } = await setup()
    const before = (await git(brain, ['rev-parse', 'HEAD'])).stdout
    await writeFile(join(brain, 'clip.mp4'), 'v')
    await autosync(syncContext(ctx), log)
    expect((await git(brain, ['rev-parse', 'HEAD'])).stdout).toBe(before)
    expect((await lstat(join(brain, 'clip.mp4'))).isFile()).toBe(true)
  })

  test('30 new images give one warning; the same files next tick give none', async () => {
    const { brain, ctx, log, logFile } = await setup()
    for (let i = 0; i < 30; i++) await writeFile(join(brain, `img${i}.png`), 'x')
    await autosync(syncContext(ctx), log)
    await autosync(syncContext(ctx), log)
    const text = await readFile(logFile, 'utf8')
    expect(text.match(/warned once: 30 new files/g)?.length).toBe(1)
    expect(text.match(/warned once/g)?.length).toBe(1)
    await writeFile(join(brain, 'img30.png'), 'x')
    await autosync(syncContext(ctx), log)
    expect((await readFile(logFile, 'utf8')).match(/warned once: 1 new file held/g)?.length).toBe(1)
  })

  test('moving a tracked image is a move, not a deletion', async () => {
    const { brain, ctx, log } = await setup()
    await mkdir(join(brain, 'memory'))
    await writeFile(join(brain, 'memory', 'pic.png'), 'picture bytes')
    await commitAll(brain, 'pic')
    await mkdir(join(brain, 'memory', 'archive'))
    await rename(join(brain, 'memory', 'pic.png'), join(brain, 'memory', 'archive', 'pic.png'))
    await autosync(syncContext(ctx), log)
    const files = await tracked(brain)
    expect(files).toContain('memory/archive/pic.png')
    expect(files).not.toContain('memory/pic.png')
    expect((await git(brain, ['status', '--porcelain'])).stdout).toBe('')
    expect(await Bun.file(join(ctx.stateDir, 'BRAIN_HELD')).exists()).toBe(false)
  })

  test('history/ is not judged; state folders match only at the folder root', async () => {
    const { brain, ctx, log } = await setup()
    await mkdir(join(brain, 'history', 'attachments'), { recursive: true })
    await writeFile(join(brain, 'history', 'attachments', 'abc.png'), 'p')
    await mkdir(join(brain, 'memory', 'canvas'), { recursive: true })
    await writeFile(join(brain, 'memory', 'canvas', 'x.md'), 'note')
    await mkdir(join(brain, 'memory', 'attachments'), { recursive: true })
    await writeFile(join(brain, 'memory', 'attachments', 'y.md'), 'note')
    await mkdir(join(brain, 'canvas'))
    await writeFile(join(brain, 'canvas', 'z.md'), 'state')
    await mkdir(join(brain, 'app', 'node_modules'), { recursive: true })
    await writeFile(join(brain, 'app', 'node_modules', 'm.md'), 'dep')
    await autosync(syncContext(ctx), log)
    const files = await tracked(brain)
    expect(files).toContain('history/attachments/abc.png')
    expect(files).toContain('memory/canvas/x.md')
    expect(files).toContain('memory/attachments/y.md')
    expect(files).not.toContain('canvas/z.md')
    expect(files).not.toContain('app/node_modules/m.md')
  })

  test('held files are never staged, even a few thousand with long names; new archive types count', async () => {
    const { brain, ctx, log } = await setup()
    const long = 'x'.repeat(120)
    for (let i = 0; i < 2500; i++) await writeFile(join(brain, `${long}-${i}.png`), 'x')
    for (const n of ['a.tgz', 'b.7z', 'c.mkv', 'd.heic']) await writeFile(join(brain, n), 'x')
    await writeFile(join(brain, 'doc.pdf'), 'x')
    await writeFile(join(brain, 'real.md'), 'n')
    await autosync(syncContext(ctx), log)
    const files = await tracked(brain)
    expect(files).toContain('real.md')
    expect(files).toContain('doc.pdf')
    expect(files.filter(f => /\.(png|tgz|7z|mkv|heic)$/.test(f))).toEqual([])
    expect((await git(brain, ['diff', '--cached', '--name-only'])).stdout).toBe('')
  })

  test('a broken BRAIN_HELD file and an unwritable state folder do not break the sync or re-warn', async () => {
    const { brain, ctx, log, logFile } = await setup()
    await writeFile(join(ctx.stateDir, 'BRAIN_HELD'), '{"not":"a list"}')
    await writeFile(join(brain, 'a.png'), 'x')
    await writeFile(join(brain, 'n.md'), 'n')
    await autosync(syncContext(ctx), log)
    expect(await tracked(brain)).toContain('n.md')
    // The file cannot be written any more: a directory sits where it should go.
    await rm(join(ctx.stateDir, 'BRAIN_HELD'), { force: true })
    await mkdir(join(ctx.stateDir, 'BRAIN_HELD'))
    await writeFile(join(brain, 'b.png'), 'x')
    await autosync(syncContext(ctx), log)
    await autosync(syncContext(ctx), log)
    const text = await readFile(logFile, 'utf8')
    expect(text.match(/warned once: 1 new file held/g)?.length).toBe(2) // a.png, then b.png: once each
    expect(text).not.toContain('brain guard failed')
  })

  test('the held list is cleared when nothing is held any more', async () => {
    const { brain, ctx, log } = await setup()
    await writeFile(join(brain, 'a.png'), 'x')
    await autosync(syncContext(ctx), log)
    expect(await Bun.file(join(ctx.stateDir, 'BRAIN_HELD')).exists()).toBe(true)
    await writeFile(join(brain, '.brain-allow'), '*.png\n')
    await autosync(syncContext(ctx), log)
    expect(await Bun.file(join(ctx.stateDir, 'BRAIN_HELD')).exists()).toBe(false)
    expect(await tracked(brain)).toContain('a.png')
  })
})

describe('brain guard follow-ups', () => {
  async function setup() {
    const root = await tempDir()
    const origin = join(root, 'origin.git')
    const brain = join(root, 'brain')
    await initBare(origin)
    await initNoUpstream(origin, brain)
    await writeFile(join(brain, 'README.md'), 'x\n')
    await writeFile(join(brain, '.gitignore'), '.watchdog/\n')
    await writeFile(join(brain, 'pic.png'), 'v1')
    await commitAll(brain, 'init')
    await git(brain, ['push', '-q', 'origin', 'main'])
    const ctx = makeTestCtx('helperbot', { botDir: brain, stateDir: join(brain, '.watchdog'), gitSync: 'on', seeyouraiHome: root })
    await mkdir(ctx.stateDir, { recursive: true })
    const log = makeLogger(join(root, 'log.txt'))
    return { root, origin, brain, ctx, log, logFile: join(root, 'log.txt') }
  }
  const remoteFiles = async (origin: string) => (await git(origin, ['ls-tree', '-r', '--name-only', 'main'])).stdout.split('\n')

  test('a tracked image moved AND edited keeps its old copy on the remote, and the owner is told', async () => {
    const { origin, brain, ctx, log, logFile } = await setup()
    await rm(join(brain, 'pic.png'))
    await mkdir(join(brain, 'archive'))
    await writeFile(join(brain, 'archive', 'pic.png'), 'v2 edited')
    await writeFile(join(brain, 'n.md'), 'note\n')
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).toContain('pic.png')
    expect(await remoteFiles(origin)).toContain('n.md')
    expect(await remoteFiles(origin)).not.toContain('archive/pic.png')
    expect((await git(brain, ['status', '--porcelain'])).stdout).toContain('D pic.png')
    expect(await readFile(logFile, 'utf8')).toContain('kept on the remote')
    await autosync(syncContext(ctx), log) // stable next tick: still held
    expect(await remoteFiles(origin)).toContain('pic.png')
  })

  test('a deliberate deletion is not pinned by an unrelated file that was already held', async () => {
    const { origin, brain, ctx, log } = await setup()
    await writeFile(join(brain, 'clip.mp4'), 'v')
    await autosync(syncContext(ctx), log) // clip.mp4 is held, and no longer new
    await rm(join(brain, 'pic.png'))
    await writeFile(join(brain, 'n.md'), 'note\n')
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).not.toContain('pic.png')
    expect(await remoteFiles(origin)).toContain('n.md')
  })

  test('a renamed and edited image stays kept across ticks; freed once its pair is allowed', async () => {
    const { origin, brain, ctx, log } = await setup()
    await rm(join(brain, 'pic.png'))
    await writeFile(join(brain, 'renamed.png'), 'v2 edited')
    await autosync(syncContext(ctx), log)
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).toContain('pic.png')
    await writeFile(join(brain, '.brain-allow'), 'renamed.png\n')
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).not.toContain('pic.png')
    expect(await remoteFiles(origin)).toContain('renamed.png')
  })

  test('once the paired new file is removed, the deletion commits', async () => {
    const { origin, brain, ctx, log } = await setup()
    await rm(join(brain, 'pic.png'))
    await mkdir(join(brain, 'archive'))
    await writeFile(join(brain, 'archive', 'pic.png'), 'v2 edited')
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).toContain('pic.png')
    await rm(join(brain, 'archive', 'pic.png'))
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).not.toContain('pic.png')
  })

  test('the pin ends when its exact partner goes, even if another file of that extension stays held', async () => {
    const { origin, brain, ctx, log } = await setup()
    await writeFile(join(brain, 'other.png'), 'o')
    await autosync(syncContext(ctx), log) // other.png is held from now on, no longer new
    await rm(join(brain, 'pic.png'))
    await writeFile(join(brain, 'renamed.png'), 'v2 edited')
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).toContain('pic.png')
    await rm(join(brain, 'renamed.png')) // other.png is still held, but is not the partner
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).not.toContain('pic.png')
  })

  test('a pin is released after 24 h, and the release is logged', async () => {
    const { origin, brain, ctx, log, logFile } = await setup()
    await rm(join(brain, 'pic.png'))
    await writeFile(join(brain, 'renamed.png'), 'v2 edited')
    let t = 1_000_000
    await autosync(syncContext(ctx), log, () => t)
    t += 23 * 3600_000
    await autosync(syncContext(ctx), log, () => t)
    expect(await remoteFiles(origin)).toContain('pic.png')
    t += 2 * 3600_000
    await autosync(syncContext(ctx), log, () => t)
    expect(await remoteFiles(origin)).not.toContain('pic.png')
    expect(await readFile(logFile, 'utf8')).toContain('released the pin on deleted pic.png')
  })

  test('a plain deletion of a tracked image, nothing held, commits as before', async () => {
    const { origin, brain, ctx, log } = await setup()
    await rm(join(brain, 'pic.png'))
    await autosync(syncContext(ctx), log)
    expect(await remoteFiles(origin)).not.toContain('pic.png')
  })

  test('git older than 2.25: exclusions as arguments, and as batches of files when too long; held files never staged', async () => {
    const { brain } = await setup()
    const old: typeof execCapture = async (cmd, opts) =>
      cmd.some(a => a.startsWith('--pathspec-from-file'))
        ? { code: 129, stdout: '', stderr: "error: unknown option `pathspec-from-file'" }
        : execCapture(cmd, opts)
    await writeFile(join(brain, 'a.png'), 'x')
    await writeFile(join(brain, 'b.md'), 'b')
    expect(await addAllExcluding(brain, ['.'], ['a.png'], old)).toBe(true)
    expect((await git(brain, ['diff', '--cached', '--name-only'])).stdout.split('\n').filter(f => f !== 'pic.png')).toEqual(['b.md'])
    await git(brain, ['reset', '-q'])
    const long = 'x'.repeat(120)
    const held: string[] = []
    for (let i = 0; i < 1200; i++) { held.push(`${long}-${i}.png`); await writeFile(join(brain, held[i]!), 'x') }
    expect(await addAllExcluding(brain, ['.'], held, old)).toBe(true)
    expect((await git(brain, ['diff', '--cached', '--name-only'])).stdout.split('\n').sort()).toEqual(['a.png', 'b.md'])
  })

  test('brain-check computes held files fresh, without staging or writing', async () => {
    const { brain, ctx } = await setup()
    await writeFile(join(brain, 'new.png'), 'x')
    expect((await currentHeld(ctx)).map(h => h.path)).toEqual(['new.png'])
    expect(await Bun.file(join(ctx.stateDir, 'BRAIN_HELD')).exists()).toBe(false)
    expect((await git(brain, ['diff', '--cached', '--name-only'])).stdout).toBe('')
    await writeFile(join(brain, '.brain-allow'), '*.png\n')
    expect(await currentHeld(ctx)).toEqual([])
  })
})

describe('autosync pushes commits the agent made itself', () => {
  async function rig(fn: (r: { origin: string; work: string; ctx: ReturnType<typeof makeTestCtx>; log: (m: string) => Promise<void>; remoteHead: (b?: string) => Promise<string> }) => Promise<void>): Promise<void> {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const work = join(root, 'work')
      await initBare(origin)
      await initClone(origin, work)
      await writeFile(join(work, 'f'), 'one\n')
      await commitAll(work, 'initial')
      expect((await git(work, ['push', '--quiet', 'origin', 'HEAD:main'])).code).toBe(0)
      const ctx = makeTestCtx('own-commits', { botDir: work, gitSync: 'auto' })
      await mkdir(ctx.stateDir, { recursive: true })
      const log = async (_m: string) => {}
      const remoteHead = async (b = 'main') => (await git(origin, ['rev-parse', `refs/heads/${b}`])).stdout
      await fn({ origin, work, ctx, log, remoteHead })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  test('a clean tree with a local commit is pushed on the next tick', async () => {
    await rig(async ({ work, ctx, log, remoteHead }) => {
      await writeFile(join(work, 'g'), 'two\n')
      await commitAll(work, 'agent commit')
      expect(await remoteHead()).not.toBe((await git(work, ['rev-parse', 'HEAD'])).stdout)
      await autosync(syncContext(ctx), log)
      expect(await remoteHead()).toBe((await git(work, ['rev-parse', 'HEAD'])).stdout)
    })
  })

  test('a dirty tree still commits and pushes', async () => {
    await rig(async ({ work, ctx, log, remoteHead }) => {
      await writeFile(join(work, 'f'), 'changed\n')
      await autosync(syncContext(ctx), log)
      expect(await remoteHead()).toBe((await git(work, ['rev-parse', 'HEAD'])).stdout)
    })
  })

  test('a differently-cased remote branch does not fool it', async () => {
    await rig(async ({ origin, work, ctx, log, remoteHead }) => {
      // A case-insensitive filesystem can make the local origin/main tracking ref point at a commit the real
      // main never got (a MAIN branch shares its name there). Forge that: origin/main claims to be up to date.
      await writeFile(join(work, 'g'), 'two\n')
      await commitAll(work, 'agent commit')
      expect((await git(work, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])).code).toBe(0)
      await autosync(syncContext(ctx), log)
      expect(await remoteHead('main')).toBe((await git(work, ['rev-parse', 'HEAD'])).stdout)
      void origin
    })
  })

  test('the sync at session start rebases onto the real branch when origin/main points elsewhere', async () => {
    await rig(async ({ origin, work, ctx, log, remoteHead }) => {
      const other = join(origin, '..', 'other')
      await initClone(origin, other)
      expect((await git(other, ['fetch', '--quiet', 'origin', 'main'])).code).toBe(0)
      expect((await git(other, ['reset', '--quiet', '--hard', 'FETCH_HEAD'])).code).toBe(0)
      await writeFile(join(other, 'stray'), 'stray\n')
      await commitAll(other, 'stray branch')
      expect((await git(other, ['push', '--quiet', 'origin', 'HEAD:stray'])).code).toBe(0)
      expect((await git(other, ['reset', '--quiet', '--hard', 'HEAD~1'])).code).toBe(0)
      await writeFile(join(other, 'up'), 'up\n')
      await commitAll(other, 'newer main')
      expect((await git(other, ['push', '--quiet', 'origin', 'HEAD:main'])).code).toBe(0)
      // What two branches named main and MAIN do on a case-insensitive disk, made to happen on any disk:
      // a plain fetch leaves origin/main on the other branch's commit.
      expect((await git(work, ['config', 'remote.origin.fetch', '+refs/heads/stray:refs/remotes/origin/main'])).code).toBe(0)
      await writeFile(join(work, 'g'), 'two\n')
      await commitAll(work, 'agent commit')
      await watchdogSyncRepo(syncContext(ctx), log)
      expect(await Bun.file(join(work, 'up')).exists()).toBe(true)
      expect(await Bun.file(join(work, 'stray')).exists()).toBe(false)
      expect(await remoteHead()).toBe((await git(work, ['rev-parse', 'HEAD'])).stdout)
    })
  })

  test('brain-check names unpushed commits, and clears once pushed', async () => {
    await rig(async ({ work, ctx, log }) => {
      const { memoryChecks } = await import('../src/brain/memory-checks.ts')
      const o = { home: ctx.seeyouraiHome, botDir: work, builtIn: [], knows: () => false, userHome: work, gitSync: 'auto' }
      expect((await memoryChecks(o)).filter(f => f.check === 'unpushed')).toEqual([])
      await writeFile(join(work, 'g'), 'two\n')
      await commitAll(work, 'agent commit')
      const found = (await memoryChecks(o)).filter(f => f.check === 'unpushed')
      expect(found.length).toBe(1)
      expect(found[0]!.text).toContain('1 commit')
      expect((await memoryChecks({ ...o, gitSync: 'off' })).filter(f => f.check === 'unpushed')).toEqual([])
      await autosync(syncContext(ctx), log)
      expect((await memoryChecks(o)).filter(f => f.check === 'unpushed')).toEqual([])
    })
  })
})

describe('dashboard Checks route shows unpushed commits', () => {
  test('GET /api/bot/<name>/checks lists them, and not when GIT_SYNC is off', async () => {
    const root = await tempDir()
    try {
      const origin = join(root, 'origin.git')
      const home = join(root, 'home')
      const work = join(root, 'helperbot')
      await initBare(origin)
      await initClone(origin, work)
      await mkdir(join(work, 'schedules'), { recursive: true })
      await writeFile(join(work, 'AGENTS.md'), 'notes\n')
      await commitAll(work, 'initial')
      expect((await git(work, ['push', '--quiet', 'origin', 'HEAD:main'])).code).toBe(0)
      await writeFile(join(work, 'g'), 'two\n')
      await commitAll(work, 'agent commit')
      await mkdir(join(home, 'bots'), { recursive: true })
      const setEnv = (extra: string) => writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${work}\n${extra}`)
      const { checksRoutes } = await import('../src/brain-care/checks-routes.ts')
      const ask = async () => {
        const res = await checksRoutes(new Request('http://localhost/api/bot/helperbot/checks'), new URL('http://localhost/api/bot/helperbot/checks'), { access: 'full' }, { seeyouraiHome: home, harnessDir: home, knows: () => false })
        return ((await res!.json()) as { findings: { check: string }[] }).findings.filter(f => f.check === 'unpushed')
      }
      await setEnv('')
      expect((await ask()).length).toBe(1)
      await setEnv('GIT_SYNC=off\n')
      expect(await ask()).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
