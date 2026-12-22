// What got in jobs' way in their own sandbox, fixed at the source: `git stash -u` half-failed on the folder Claude Code's
// sandbox makes in the checkout, and tests that need what the sandbox blocks failed there like regressions. Invented folders and names only.

import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { excludeJobLeftovers, JOB_GIT_EXCLUDES, prepareJobWorktree } from '../src/workers/repo.ts'
import { jobHeader, JOB_SANDBOX_FILES_LINE, JOB_SANDBOX_TESTS_LINE } from '../src/link/agent-package.ts'
import { can, missing, needs } from './helpers/capabilities.ts'
import { mkdtemp } from './tmp.ts'

const temp = async (tag: string) => realpath(await mkdtemp(join(tmpdir(), `syai-friction-${tag}-`)))

const git = (cwd: string, ...args: string[]) => spawnSync('git', args, {
  cwd, encoding: 'utf8',
  // As a job's git runs (jobEnv): no global or system settings, no global excludes file.
  env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'demo', GIT_AUTHOR_EMAIL: 'demo@example.com', GIT_COMMITTER_NAME: 'demo', GIT_COMMITTER_EMAIL: 'demo@example.com' },
})

describe('git in a job\'s checkout never counts Claude Code\'s .claude/.cc-writes', () => {
  test('excluded in .git/info/exclude: status does not list it and stash -u leaves it alone', async () => {
    const dir = await temp('exclude')
    expect(git(dir, 'init', '-q').status).toBe(0)
    await writeFile(join(dir, 'a.txt'), 'one\n')
    git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'init')
    await excludeJobLeftovers(dir)
    await excludeJobLeftovers(dir) // once only
    const exclude = await readFile(join(dir, '.git', 'info', 'exclude'), 'utf8')
    for (const p of JOB_GIT_EXCLUDES) expect(exclude.split('\n').filter(l => l === p)).toHaveLength(1)
    await mkdir(join(dir, '.claude', '.cc-writes'), { recursive: true })
    await writeFile(join(dir, '.claude', '.cc-writes', 'w1'), 'x')
    await writeFile(join(dir, 'new.txt'), 'mine\n')
    expect(git(dir, 'status', '--porcelain', '-uall').stdout.trim()).toBe('?? new.txt')
    expect(git(dir, 'stash', 'push', '-u', '-q').status).toBe(0)
    expect(git(dir, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').stdout.trim()).toBe('new.txt')
    expect(await readFile(join(dir, '.claude', '.cc-writes', 'w1'), 'utf8')).toBe('x')
  })

  test('nothing is written through a .git that is a link or a file', async () => {
    const dir = await temp('exclude-link')
    const elsewhere = await temp('exclude-elsewhere')
    await symlink(elsewhere, join(dir, '.git'))
    await excludeJobLeftovers(dir)
    expect(spawnSync('ls', ['-A', elsewhere], { encoding: 'utf8' }).stdout).toBe('')
    const filed = await temp('exclude-file')
    await writeFile(join(filed, '.git'), 'gitdir: /elsewhere\n')
    await excludeJobLeftovers(filed)
    expect(await readFile(join(filed, '.git'), 'utf8')).toBe('gitdir: /elsewhere\n')
  })

  test('a repo job\'s checkout comes with it', async () => {
    const home = await temp('repo-home')
    const origin = await temp('origin')
    git(origin, 'init', '-q', '-b', 'main')
    await writeFile(join(origin, 'README.md'), 'demo\n')
    git(origin, 'add', '.'); git(origin, 'commit', '-qm', 'init')
    const jobDir = join(home, 'jobs', 'j-exclude01')
    await mkdir(join(home, 'jobs'), { recursive: true })
    await prepareJobWorktree({ home, jobDir, repo: origin, ref: 'main', allowLocal: true })
    expect(await readFile(join(jobDir, '.git', 'info', 'exclude'), 'utf8')).toContain('**/.claude/.cc-writes/')
  })
})

describe('tests that need what a job sandbox blocks skip there, saying so', () => {
  test('a repo job is told those skips are expected', () => {
    expect(jobHeader('helperbot', { now: 0, repo: true })).toContain(JOB_SANDBOX_TESTS_LINE)
    expect(jobHeader('helperbot', { now: 0 })).not.toContain(JOB_SANDBOX_TESTS_LINE)
    expect(JOB_SANDBOX_TESTS_LINE).toContain('needs <capability>')
  })
  test('a repo job is told up front that skills folders may be closed and a Mac has no timeout', () => {
    expect(jobHeader('helperbot', { now: 0, repo: true })).toContain(JOB_SANDBOX_FILES_LINE)
    expect(jobHeader('helperbot', { now: 0 })).not.toContain(JOB_SANDBOX_FILES_LINE)
    for (const word of ['.agents/skills', '.claude/skills', 'patch', '`timeout`']) expect(JOB_SANDBOX_FILES_LINE).toContain(word)
    expect(JOB_SANDBOX_FILES_LINE).not.toContain('\n')
  })
  test('the reason names what is missing; nothing is missing outside a sandbox', () => {
    const why = missing('tmux', 'ps', 'lsof', 'listen', 'sandbox-exec')
    if (why) expect(why).toMatch(/^needs /)
    else for (const c of ['tmux', 'ps', 'lsof', 'listen', 'sandbox-exec'] as const) expect(can(c)).toBe(true)
    expect(missing()).toBeNull()
    expect(typeof needs('listen').test).toBe('function')
  })
})
