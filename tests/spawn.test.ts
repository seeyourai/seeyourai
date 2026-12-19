// Tests for commands/spawn-session.ts and commands/spawn-worktree.ts.
//
// spawnWorktree is exercised against real temp git repos (no shims — git
// itself is fast and side-effect-free in a tmpdir).
//
// spawnSession is exercised against a REAL tmux, but isolated from this
// machine's actual tmux server: this test file runs on the same host that
// backs live seeyourai bot attach sessions (e.g. "alphabot"), so tests point
// TMUX_TMPDIR at a private tmpdir for the duration of the describe block —
// tmux auto-starts a fresh server per socket dir, so this never touches the
// shared default server or its sessions. A fake `claude` shim (prepended to
// PATH) stands in for the real CLI so tests never launch a real Claude Code
// process with --dangerously-skip-permissions.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execCapture } from '../src/lib/system/proc.ts'
import { killTestServer, signalWritten, untilWritten } from './tmux-sandbox.ts'
import { hasSession, killSession } from '../src/lib/system/tmux.ts'
import { spawnSession } from '../src/commands/spawn-session.ts'
import { spawnWorktree } from '../src/commands/spawn-worktree.ts'
import { mkdtemp } from './tmp'

async function git(dir: string, args: string[]) {
  const r = await execCapture(['git', '-C', dir, ...args])
  if (r.code !== 0) throw new Error(`git -C ${dir} ${args.join(' ')} failed: ${r.stderr}`)
  return r
}

async function initRepo(dir: string): Promise<void> {
  await git(dir, ['init', '-q', '-b', 'main'])
  await git(dir, ['config', 'user.email', 'test@example.com'])
  await git(dir, ['config', 'user.name', 'Test'])
  await writeFile(join(dir, 'README.md'), 'hello\n')
  await git(dir, ['add', '.'])
  await git(dir, ['commit', '-q', '-m', 'init'])
}

describe('spawnWorktree', () => {
  let base: string
  let projectsDir: string
  let worktreesDir: string
  let repo: string

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'syai-spawn-wt-'))
    projectsDir = join(base, 'projects')
    worktreesDir = join(base, 'worktrees')
    await mkdir(projectsDir, { recursive: true })
    repo = join(projectsDir, 'myrepo')
    await mkdir(repo, { recursive: true })
    await initRepo(repo)
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  test('existing local branch is checked out into the worktree', async () => {
    await git(repo, ['branch', 'feature-local'])
    const result = await spawnWorktree(
      repo,
      'feature-local',
      undefined,
      { projectsDir, worktreesDir, noSession: true },
      () => {},
    )
    expect(result.created).toBe(true)
    expect(result.worktreeDir).toBe(join(worktreesDir, 'myrepo__feature-local'))
    const branch = await git(result.worktreeDir, ['rev-parse', '--abbrev-ref', 'HEAD'])
    expect(branch.stdout).toBe('feature-local')
  })

  test('existing origin/<branch> creates a new tracking branch', async () => {
    const bare = join(base, 'origin.git')
    await execCapture(['git', 'init', '-q', '--bare', bare])
    await git(repo, ['remote', 'add', 'origin', bare])
    await git(repo, ['push', '-q', 'origin', 'main'])
    await git(repo, ['checkout', '-q', '-b', 'feature-remote'])
    await git(repo, ['push', '-q', 'origin', 'feature-remote'])
    await git(repo, ['checkout', '-q', 'main'])
    await git(repo, ['branch', '-D', 'feature-remote'])
    await git(repo, ['fetch', '-q', 'origin'])

    const result = await spawnWorktree(
      repo,
      'feature-remote',
      undefined,
      { projectsDir, worktreesDir, noSession: true },
      () => {},
    )
    expect(result.created).toBe(true)
    const branch = await git(result.worktreeDir, ['rev-parse', '--abbrev-ref', 'HEAD'])
    expect(branch.stdout).toBe('feature-remote')
    const upstream = await execCapture([
      'git',
      '-C',
      result.worktreeDir,
      'rev-parse',
      '--abbrev-ref',
      '--symbolic-full-name',
      '@{u}',
    ])
    expect(upstream.stdout).toBe('origin/feature-remote')
  })

  test('brand-new branch name creates a new branch off HEAD', async () => {
    const result = await spawnWorktree(
      repo,
      'brand-new',
      undefined,
      { projectsDir, worktreesDir, noSession: true },
      () => {},
    )
    expect(result.created).toBe(true)
    const branch = await git(result.worktreeDir, ['rev-parse', '--abbrev-ref', 'HEAD'])
    expect(branch.stdout).toBe('brand-new')
    const wtHead = await git(result.worktreeDir, ['rev-parse', 'HEAD'])
    const mainHead = await git(repo, ['rev-parse', 'main'])
    expect(wtHead.stdout).toBe(mainHead.stdout)
  })

  test('existing worktree directory short-circuits without recreating', async () => {
    const logs: string[] = []
    const log = (m: string) => logs.push(m)

    const first = await spawnWorktree(repo, 'brand-new', undefined, { projectsDir, worktreesDir, noSession: true }, log)
    expect(first.created).toBe(true)

    logs.length = 0
    const second = await spawnWorktree(repo, 'brand-new', undefined, { projectsDir, worktreesDir, noSession: true }, log)
    expect(second.created).toBe(false)
    expect(second.worktreeDir).toBe(first.worktreeDir)
    expect(logs.some(l => l.includes('already exists'))).toBe(true)

    const list = await execCapture(['git', '-C', repo, 'worktree', 'list'])
    const matches = list.stdout.split('\n').filter(l => l.includes('myrepo__brand-new'))
    expect(matches.length).toBe(1)
  })

  test('repo not found throws', async () => {
    await expect(
      spawnWorktree(join(projectsDir, 'nope'), 'x', undefined, { projectsDir, worktreesDir, noSession: true }, () => {}),
    ).rejects.toThrow(/repo not found/)
  })

  test('non-git directory throws', async () => {
    const notGit = join(projectsDir, 'plain')
    await mkdir(notGit, { recursive: true })
    await expect(
      spawnWorktree(notGit, 'x', undefined, { projectsDir, worktreesDir, noSession: true }, () => {}),
    ).rejects.toThrow(/not a git repo/)
  })
})

describe('spawnSession (isolated tmux server + fake claude shim)', () => {
  let base: string
  let binDir: string
  let markerFile: string
  let sockDir: string
  let origPath: string | undefined
  let origTmuxTmpdir: string | undefined
  let sessionsToKill: string[] = []

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'syai-spawn-session-'))
    binDir = join(base, 'bin')
    await mkdir(binDir, { recursive: true })
    markerFile = join(base, 'invocations.log')

    // Stands in for the real `claude` CLI: records its argv and idles, so a
    // spawned pane stays alive long enough for has-session / capture-pane
    // checks without ever running the real, dangerous, network-touching CLI.
    // It says when it has (signalWritten, see untilWritten), so no test waits on the clock.
    const shim = `#!/bin/bash\necho "$@" >> '${markerFile}'\n${signalWritten(markerFile, 'claude')}\nexec sleep 60\n`
    const claudePath = join(binDir, 'claude')
    await writeFile(claudePath, shim)
    await chmod(claudePath, 0o755)

    origPath = process.env.PATH
    origTmuxTmpdir = process.env.TMUX_TMPDIR
    process.env.PATH = `${binDir}:${origPath ?? ''}`
    // The tmux socket dir must be SHORT: tmux appends `/tmux-<uid>/default`, and
    // a Unix domain socket path can't exceed ~104 bytes (sun_path). Nesting it
    // under our long `mkdtemp` base (macOS `/var/folders/...`) overflows that
    // limit and every tmux call fails with "File name too long". Give the socket
    // its own short-prefixed tmpdir instead, decoupled from `base`.
    sockDir = await mkdtemp(join(tmpdir(), 'bhs-'))
    process.env.TMUX_TMPDIR = sockDir
    // A tmux server exits with its last session. Each test closes its own, so the next one could reach a server that was
    // just shutting down ("no server running"). This session keeps one server up for all of them.
    if (Bun.which('tmux')) await execCapture(['tmux', 'new-session', '-d', '-s', 'keeper', 'sleep 300'])
  })

  afterAll(async () => {
    await killTestServer(sockDir)
    if (origPath === undefined) delete process.env.PATH
    else process.env.PATH = origPath
    if (origTmuxTmpdir === undefined) delete process.env.TMUX_TMPDIR
    else process.env.TMUX_TMPDIR = origTmuxTmpdir
    await rm(base, { recursive: true, force: true })
    if (sockDir) await rm(sockDir, { recursive: true, force: true })
  })

  afterEach(async () => {
    for (const s of sessionsToKill) await killSession(s).catch(() => {})
    sessionsToKill = []
  })

  needs('tmux').test('spawns a new session running the (shimmed) claude with expected args', async () => {
    const dir = join(base, 'projdir')
    await mkdir(dir, { recursive: true })
    const logs: string[] = []

    const result = await spawnSession(dir, 'hello world', {}, m => logs.push(m))
    sessionsToKill.push(result.sessionName)

    expect(result.alreadyRunning).toBe(false)
    expect(result.sessionName.startsWith('projdir-on-')).toBe(true)
    expect(await hasSession(result.sessionName)).toBe(true)
    expect(logs.some(l => l.startsWith('spawned:'))).toBe(true)
    expect(logs.some(l => l.includes('prompt: hello world'))).toBe(true)

    const marker = await untilWritten(markerFile, 'claude', t => t.includes(result.sessionName))
    expect(marker).toContain('--permission-mode auto')
    expect(marker).toContain('--remote-control')
    expect(marker).toContain(result.sessionName)
    expect(marker).toContain('hello world')
  })

  needs('tmux').test('does not spawn a duplicate session when one is already running', async () => {
    const dir = join(base, 'projdir2')
    await mkdir(dir, { recursive: true })

    const first = await spawnSession(dir, undefined, {}, () => {})
    sessionsToKill.push(first.sessionName)
    const before = await untilWritten(markerFile, 'claude', t => t.includes(first.sessionName))
    const invocationsBefore = before.split('\n').filter(Boolean).length

    const logs: string[] = []
    const second = await spawnSession(dir, undefined, {}, m => logs.push(m))

    expect(second.alreadyRunning).toBe(true)
    expect(second.sessionName).toBe(first.sessionName)
    expect(logs.some(l => l.includes('already running'))).toBe(true)

    // No second `claude` was launched for the already-running dir: it would run in a session of its
    // own, and spawnSession has made any session it makes by the time it returns.
    const sessions = (await execCapture(['tmux', 'list-sessions', '-F', '#{session_name}'])).stdout.split('\n').filter(Boolean)
    expect(sessions.filter(n => n.startsWith('projdir2-on-'))).toEqual([first.sessionName])
    const after = await readFile(markerFile, 'utf8').catch(() => '')
    const invocationsAfter = after.split('\n').filter(Boolean).length
    expect(invocationsAfter).toBe(invocationsBefore)
  })

  test('throws when the target directory does not exist', async () => {
    await expect(spawnSession(join(base, 'does-not-exist'), undefined, {}, () => {})).rejects.toThrow(
      /directory not found/,
    )
  })
})
